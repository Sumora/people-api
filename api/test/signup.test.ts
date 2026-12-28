import { describe, expect, it, vi } from "vitest";
import { addressOf, isThrowaway, ownDomain } from "../src/email";
import { network } from "../src/http";
import { HOME, ask, bearer, booksAreRight, call, count, elsewhere, env, fakes, join, joinWeb, lastCode, web } from "./help";

const signup = (email: string, headers: Record<string, string> = elsewhere(), more: Partial<typeof env> = {}) => call("POST", "/v1/signup", { body: { email }, headers, env: more });
const verify = (email: string, code: string, headers: Record<string, string> = elsewhere()) => call("POST", "/v1/signup/verify", { body: { email, code }, headers });

describe("sign-up", () => {
  it("gives a key and one dollar, and keeps only a hash of the key", async () => {
    const a = await join("ann@example.org");
    expect(a.key).toMatch(/^ppl_live_[A-Za-z0-9]{40}$/);
    expect(a).toMatchObject({ credit_usd: 1, new_account: true });
    const row = await env.DB.prepare("SELECT * FROM api_keys").first<Record<string, string>>();
    expect(row!.last4).toBe(a.key.slice(-4));
    expect(JSON.stringify(row)).not.toContain(a.key.slice(9));
    await booksAreRight();
  });

  it("gives an old account a new key but no new dollar", async () => {
    const a = await join("ann@example.org");
    await ask(a.key);
    vi.useFakeTimers({ now: Date.now() + 61_000, toFake: ["Date"] });
    const b = await join("ann@example.org");
    expect(b).toMatchObject({ new_account: false, credit_usd: 0.98 });
    expect(b.key).not.toBe(a.key);
    expect((await ask(a.key)).status).toBe(200);
  });

  it("does not tell whether an address has an account", async () => {
    await join("known@example.org");
    vi.useFakeTimers({ now: Date.now() + 61_000, toFake: ["Date"] });
    const known = await signup("known@example.org");
    const unknown = await signup("unknown@example.org");
    expect([known.status, known.text]).toEqual([unknown.status, unknown.text]);
    const [k2, u2] = [await signup("known@example.org"), await signup("unknown@example.org")];
    expect(k2.status).toBe(429);
    expect(k2.text).toBe(u2.text);
    const [k3, u3] = [await verify("known@example.org", "000000"), await verify("never@example.org", "000000")];
    expect([k3.status, k3.text]).toEqual([u3.status, u3.text]);
  });

  it("knows one person behind plus-tags, dots, capitals and googlemail", async () => {
    for (const e of ["annlee@gmail.com", "Ann.Lee@Gmail.com", "a.n.n.lee+1@googlemail.com", "ANNLEE+x+y@gmail.com"]) expect(addressOf(e).norm).toBe("annlee@gmail.com");
    expect(addressOf("Bob+news@Example.org").norm).toBe("bob@example.org");
    expect(addressOf("a.b@example.org").norm).toBe("a.b@example.org");
    await join("annlee@gmail.com");
    vi.useFakeTimers({ now: Date.now() + 61_000, toFake: ["Date"] });
    expect(await join("ann.lee+2@googlemail.com")).toMatchObject({ new_account: false });
    expect(await count("SELECT COUNT(*) AS n FROM accounts")).toBe(1);
  });

  it("sends the code of an account only to the address it was made with", async () => {
    await join("bob@company.example");
    vi.useFakeTimers({ now: Date.now() + 61_000, toFake: ["Date"] });
    await signup("bob+evil@company.example");
    expect(fakes.mails.at(-1)!.to).toEqual(["bob@company.example"]);
  });

  it("does not let a code for one mailbox open an account made meanwhile with another", async () => {
    await signup("bob+evil@company.example");
    const evil = lastCode();
    await env.DB.prepare("INSERT INTO accounts VALUES ('x', 'bob@company.example', 'bob@company.example', 0, 0, 1)").run();
    expect((await verify("bob+evil@company.example", evil)).status).toBe(400);
  });

  it("refuses throw-away mail, also on a subdomain, and nonsense", async () => {
    expect(isThrowaway("x@mailinator.com")).toBe(true);
    expect(isThrowaway("x@deep.mailinator.com")).toBe(true);
    expect(isThrowaway("x@gmail.com")).toBe(false);
    for (const e of ["x@mailinator.com", "x@a.mailinator.com", "x", "x@y", "+a@example.org", "a@b@example.org", "a b@example.org", "a@example.org\nbcc: c@example.org", "ä@example.org", "a@[127.0.0.1]", "", 5, null]) {
      expect((await call("POST", "/v1/signup", { body: { email: e }, headers: elsewhere() })).status, String(e)).toBe(400);
    }
    expect(fakes.mails).toHaveLength(0);
  });

  it("takes a code once, also when two calls send it at the same moment", async () => {
    await signup("ann@example.org");
    const code = lastCode();
    const both = await Promise.all([verify("ann@example.org", code), verify("ann@example.org", code), verify("ann@example.org", code)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 400, 400]);
    expect((await verify("ann@example.org", code)).status).toBe(400);
    expect(await count("SELECT COUNT(*) AS n FROM api_keys")).toBe(1);
  });

  it("allows 5 guesses, also in parallel, and then not even the right code", async () => {
    await signup("ann@example.org");
    const code = lastCode();
    const wrong = code === "111111" ? "222222" : "111111";
    await Promise.all(Array.from({ length: 5 }, () => verify("ann@example.org", wrong)));
    expect((await verify("ann@example.org", code)).status).toBe(400);
  });

  it("lets a code get old after 10 minutes", async () => {
    await signup("ann@example.org");
    const code = lastCode();
    vi.useFakeTimers({ now: Date.now() + 10 * 60_000 + 1, toFake: ["Date"] });
    expect((await verify("ann@example.org", code)).status).toBe(400);
  });

  it("sends one code a minute, and five a day to an address from one network, whatever its tag", async () => {
    // From noon on, so that the day does not end in the middle of the test.
    const noon = Math.floor(Date.now() / 86_400_000) * 86_400_000 + 43_200_000;
    vi.useFakeTimers({ now: noon, toFake: ["Date"] });
    const [stranger, home] = [elsewhere(), elsewhere()];
    expect((await signup("ann@example.org", stranger)).status).toBe(202);
    const soon = await signup("ann+2@example.org", stranger);
    expect(soon.status).toBe(429);
    expect(Number(soon.headers.get("retry-after"))).toBeGreaterThan(0);
    let minute = 1;
    const again = async (from: Record<string, string>) => (vi.setSystemTime(noon + minute++ * 60_000), (await signup("ann@example.org", from)).status);
    for (let i = 1; i < 5; i++) expect(await again(stranger)).toBe(202);
    expect(await again(stranger)).toBe(429);
    expect(fakes.mails).toHaveLength(5);
    // A stranger who used up five of them does not lock her out.
    expect(await again(home)).toBe(202);
    // But all together it ends somewhere.
    const all = [];
    for (let i = 0; i < 12; i++) all.push(await again(elsewhere()));
    expect(all.filter((st) => st === 202)).toHaveLength(9);
    expect(fakes.mails).toHaveLength(15);
  });

  it("lets an older code live on next to a new one, and a stranger's guesses do not use it up", async () => {
    const [home, stranger] = [elsewhere(), elsewhere()];
    await signup("ann@example.org", home);
    const code = lastCode();
    vi.useFakeTimers({ now: Date.now() + 61_000, toFake: ["Date"] });
    await signup("ann@example.org", stranger);
    const wrong = ["111111", "222222", "333333"].find((w) => !fakes.mails.some((m) => m.text.includes(w)))!;
    for (let i = 0; i < 12; i++) expect((await verify("ann@example.org", wrong, stranger)).status).toBe(400);
    // The five tries for all other networks are used up, but not those of the network that asked.
    expect((await verify("ann@example.org", code, elsewhere())).status).toBe(400);
    expect((await verify("ann@example.org", code, home)).status).toBe(200);
    expect(await count("SELECT COUNT(*) AS n FROM codes")).toBe(0);
  });

  it("does not lose a good code when there is no place for a new account", async () => {
    const office = { "cf-connecting-ip": "203.0.113.60" };
    for (let i = 0; i < 4; i++) await signup(`o${i}@example.org`, office);
    const codes = fakes.mails.map((m) => m.text.match(/\b\d{6}\b/)![0]);
    for (let i = 0; i < 3; i++) expect((await verify(`o${i}@example.org`, codes[i]!, office)).status).toBe(200);
    expect((await verify("o3@example.org", codes[3]!, office)).status).toBe(429);
    expect((await verify("o3@example.org", codes[3]!)).status).toBe(200);
  });

  it("sends at most ten codes a day to one network, and believes only CF-Connecting-IP", async () => {
    const all = [];
    for (let i = 0; i < 12; i++) {
      all.push((await signup(`p${i}@example.org`, { "cf-connecting-ip": "203.0.113.9", "x-forwarded-for": `10.0.0.${i}`, "x-real-ip": `10.0.1.${i}`, "true-client-ip": `10.0.2.${i}`, forwarded: `for=10.0.3.${i}` })).status);
    }
    expect(all.filter((s) => s === 202)).toHaveLength(10);
  });

  it("counts a whole IPv6 /64 as one network", () => {
    const n = (ip: string) => network(new Request(HOME, { headers: { "cf-connecting-ip": ip } }));
    expect(n("2001:db8:1:2::1")).toBe(n("2001:0db8:1:2:ffff:1:2:3"));
    expect(n("2001:db8:1:2::1")).not.toBe(n("2001:db8:1:3::1"));
    expect(n("2001:db8::1")).toBe(n("2001:db8:0:0:9::"));
    expect(n("::ffff:203.0.113.9")).toBe("203.0.113.9");
  });

  it("makes at most three accounts a day for one network, and as many as the var says for all", async () => {
    const home = { "cf-connecting-ip": "203.0.113.50" };
    const got = [];
    for (let i = 0; i < 4; i++) {
      await signup(`h${i}@example.org`, home);
      got.push((await verify(`h${i}@example.org`, lastCode(), home)).status);
    }
    expect(got).toEqual([200, 200, 200, 429]);

    const few = { NEW_ACCOUNTS_PER_DAY: "4" };
    await signup("i1@example.com");
    expect((await call("POST", "/v1/signup/verify", { body: { email: "i1@example.com", code: lastCode() }, headers: elsewhere(), env: few })).status).toBe(200);
    await signup("i2@example.com");
    expect((await call("POST", "/v1/signup/verify", { body: { email: "i2@example.com", code: lastCode() }, headers: elsewhere(), env: few })).status).toBe(429);
  });

  it("counts an IPv6 /48 too: 30 codes and 6 accounts a day", async () => {
    const n = (ip: string) => network(new Request(HOME, { headers: { "cf-connecting-ip": ip } }), true);
    expect(n("2001:db8:1:2::1")).toBe(n("2001:db8:1:ffff::1"));
    expect(n("2001:db8:1:2::1")).not.toBe(n("2001:db8:2:2::1"));
    expect(n("203.0.113.9")).toBe("203.0.113.9");
    const from = (i: number) => ({ "cf-connecting-ip": `2001:db8:1:${i.toString(16)}::1` });
    const got = [];
    for (let i = 0; i < 40; i++) got.push((await signup(`x${i}@gmail.com`, from(i))).status);
    expect(got.filter((st) => st === 202)).toHaveLength(30);
    expect((await signup("y@gmail.com", { "cf-connecting-ip": "2001:db8:2::1" })).status).toBe(202);
    const codes = fakes.mails.slice(0, 8).map((m) => m.text.match(/\b\d{6}\b/)![0]);
    const made = [];
    for (const [i, code] of codes.entries()) made.push((await verify(`x${i}@gmail.com`, code, from(i))).status);
    expect(made).toEqual([200, 200, 200, 200, 200, 200, 429, 429]);
  });

  it("allows 4 new accounts a day for a mail domain, but not for the big providers", async () => {
    const make = async (email: string) => (await signup(email), (await verify(email, lastCode())).status);
    const own = [];
    for (const e of ["a@acme.dev", "b@acme.dev", "c@mail.acme.dev", "d@x.acme.dev", "e@acme.dev"]) own.push(await make(e));
    expect(own).toEqual([200, 200, 200, 200, 429]);
    for (let i = 0; i < 6; i++) expect(await make(`p${i}@gmail.com`)).toBe(200);
    // x@anything.fastmail.com is free to make for whoever has one address there.
    expect([ownDomain("a@one.fastmail.com"), ownDomain("a@fastmail.com"), ownDomain("a@acme.co.uk")]).toEqual(["fastmail.com", null, "acme.co.uk"]);
  });

  it("keeps a part of the day's codes for people with an account, in the same words for all", async () => {
    await join("payer@example.org");
    const o = { CODE_MAILS_PER_DAY: "6" }; // four for everybody, two more for accounts
    const from = (i: number) => ({ "cf-connecting-ip": `2001:db8:${i}::1` });
    for (let i = 0; i < 3; i++) expect((await signup(`flood${i}@gmail.com`, from(i), o)).status).toBe(202);
    vi.useFakeTimers({ now: Date.now() + 61_000, toFake: ["Date"] });
    const mails = fakes.mails.length;
    const stranger = await signup("new@example.org", elsewhere(), o);
    expect(fakes.mails).toHaveLength(mails);
    const payer = await signup("payer@example.org", elsewhere(), o);
    expect(fakes.mails).toHaveLength(mails + 1);
    expect([payer.status, payer.text]).toEqual([stranger.status, stranger.text]);
    expect(payer.body.message).toContain("no codes left for new accounts");
    expect((await verify("payer@example.org", lastCode())).status).toBe(200);
    vi.setSystemTime(Date.now() + 61_000);
    expect((await signup("payer@example.org", elsewhere(), o)).status).toBe(202);
    vi.setSystemTime(Date.now() + 61_000);
    const [p, s] = [await signup("payer@example.org", elsewhere(), o), await signup("new2@example.org", elsewhere(), o)];
    expect([p.status, p.body.error]).toEqual([429, "slow_down"]);
    expect(p.text).toBe(s.text);
  });

  it("lets people in when the API is off, to delete their account, and nobody new", async () => {
    await join("ann@example.org");
    vi.useFakeTimers({ now: Date.now() + 61_000, toFake: ["Date"] });
    const off = { API_ON: "off" };
    const mails = fakes.mails.length;
    const headers = { ...elsewhere(), ...web };
    const stranger = await signup("new@example.org", headers, off);
    expect(fakes.mails).toHaveLength(mails);
    const known = await signup("ann@example.org", headers, off);
    expect([known.status, known.text]).toEqual([stranger.status, stranger.text]);
    const r = await call("POST", "/v1/signup/verify", { body: { email: "ann@example.org", code: lastCode() }, headers, env: off });
    expect(r.status).toBe(200);
    const cookie = r.headers.get("set-cookie")!.split(";")[0]!;
    expect((await call("DELETE", "/v1/account", { headers: { cookie, ...web }, env: off })).status).toBe(200);
    // A code from before the switch makes no new account.
    await signup("late@example.org", headers);
    expect(await call("POST", "/v1/signup/verify", { body: { email: "late@example.org", code: lastCode() }, headers, env: off })).toMatchObject({ status: 503, body: { error: "closed" } });
    expect(await count("SELECT COUNT(*) AS n FROM accounts")).toBe(0);
  });

  it("writes no address, code or key into the log", async () => {
    const lines: string[] = [];
    for (const m of ["log", "error", "warn", "info"] as const) vi.spyOn(console, m).mockImplementation((...a) => void lines.push(a.join(" ")));
    const a = await join("secret.person@example.org");
    fakes.finder = () => new Response("boom", { status: 500 });
    await ask(a.key, "acme.com", { headers: { "x-search-provider": "linkup", "x-search-key": "sk-very-secret" } });
    fakes.finder = () => { throw new Error("sk-very-secret in a stack"); };
    await ask(a.key, "acme.com", { headers: { "x-search-provider": "linkup", "x-search-key": "sk-very-secret" } });
    const all = lines.join("\n");
    expect(all).toContain("finder");
    for (const s of ["secret.person", a.key, "sk-very-secret", "Ann Lee"]) expect(all).not.toContain(s);
  });

  it("does not print codes on a real server that has no mail key", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await signup("a@example.org", elsewhere(), { RESEND_API_KEY: "" })).status).toBe(500);
    expect(log).not.toHaveBeenCalled();
  });
});

describe("sessions on the website", () => {
  it("come as a strict cookie, only on our own page, and are kept as a hash", async () => {
    const program = await join("a@example.org");
    expect(program.cookie).toBe("");
    await call("POST", "/v1/signup", { body: { email: "b@example.org" }, headers: { ...elsewhere(), ...web } });
    const r = await call("POST", "/v1/signup/verify", { body: { email: "b@example.org", code: lastCode() }, headers: { ...elsewhere(), ...web } });
    const cookie = r.headers.get("set-cookie")!;
    expect(cookie).toMatch(/^__Host-s=[A-Za-z0-9]{43}; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=2592000$/);
    const { hash } = (await env.DB.prepare("SELECT hash FROM sessions").first<{ hash: string }>())!;
    expect(cookie).not.toContain(hash);
  });

  it("never take over a token that was planted before (session fixation)", async () => {
    const planted = `__Host-s=${"A".repeat(43)}`;
    const me = await join("a@example.org", { headers: { ...web, cookie: planted } });
    expect(me.cookie).not.toBe(planted);
    expect((await call("GET", "/v1/account", { headers: { cookie: planted } })).status).toBe(401);
  });

  it("end the old session at a new sign-in, at sign-out and after 30 days", async () => {
    const a = await joinWeb("a@example.org");
    const start = Date.now();
    vi.useFakeTimers({ now: start + 61_000, toFake: ["Date"] });
    const b = await join("a@example.org", { headers: { ...web, cookie: a.cookie } });
    expect(b.key).toBeNull(); // has a key already: signed in, no trail of keys
    expect((await call("GET", "/v1/account", { headers: { cookie: a.cookie } })).status).toBe(401);
    expect((await call("GET", "/v1/account", { headers: { cookie: b.cookie } })).status).toBe(200);
    vi.setSystemTime(start + 31 * 86_400_000);
    expect((await call("GET", "/v1/account", { headers: { cookie: b.cookie } })).status).toBe(401);
    vi.setSystemTime(start + 62_000);
    await call("POST", "/v1/signout", { headers: { ...web, cookie: b.cookie } });
    expect((await call("GET", "/v1/account", { headers: { cookie: b.cookie } })).status).toBe(401);
  });

  it("cannot be used from another website", async () => {
    const me = await joinWeb("a@example.org");
    for (const origin of ["https://evil.test", "null", "https://api.test.evil.test", "http://api.test"]) {
      const headers = { cookie: me.cookie, origin };
      expect((await call("POST", "/v1/keys", { body: {}, headers })).status).toBe(403);
      expect((await call("POST", "/v1/who", { body: { website: "acme.com" }, headers })).status).toBe(403);
      expect((await call("DELETE", "/v1/account", { headers })).status).toBe(403);
      expect((await call("POST", "/v1/signup", { body: { email: "x@example.org" }, headers })).status).toBe(403);
      expect((await call("POST", "/v1/signup/verify", { body: { email: "x@example.org", code: "123456" }, headers })).status).toBe(403);
      expect((await call("POST", "/remove", { body: "website=acme.com&name=Ann+Lee&email=a@example.org", headers })).status).toBe(403);
    }
    // No Origin at all, and a link that a visitor only clicks on.
    expect((await call("POST", "/v1/keys", { body: {}, headers: { cookie: me.cookie } })).status).toBe(403);
    expect((await call("GET", "/v1/who?website=acme.com", { headers: { cookie: me.cookie } })).status).toBe(403);
    expect(fakes.asked).toHaveLength(0);
  });
});

describe("keys and account", () => {
  it("makes, lists and deletes keys, but never a stranger's", async () => {
    const a = await joinWeb("a@example.org");
    const b = await joinWeb("b@example.org");
    const [mine, theirs] = [{ cookie: a.cookie, ...web }, { cookie: b.cookie, ...web }];
    const made = await call("POST", "/v1/keys", { body: { name: "  Script\n<b> " }, headers: mine });
    expect(made).toMatchObject({ status: 201, body: { name: "Script <b>" } });
    const path = `/v1/keys/${made.body.id}`;
    const strange = await call("DELETE", path, { headers: theirs });
    const missing = await call("DELETE", "/v1/keys/key_doesnotexist", { headers: theirs });
    expect(strange.status).toBe(404);
    expect(strange.text).toBe(missing.text);
    expect((await ask(made.body.api_key)).status).toBe(200);
    expect((await call("GET", "/v1/keys", { headers: bearer(a.key) })).body.keys).toHaveLength(2);
    expect((await call("GET", "/v1/keys", { headers: bearer(a.key) })).text).not.toContain("api_key");
    expect((await call("DELETE", path, { headers: mine })).status).toBe(200);
    expect((await ask(made.body.api_key)).body.error).toBe("bad_key");
  });

  it("does not let a stolen key make another one, or take the others away", async () => {
    const a = await joinWeb("a@example.org");
    const other = (await call("POST", "/v1/keys", { body: {}, headers: { cookie: a.cookie, ...web } })).body;
    const stolen = bearer(a.key);
    expect(await call("POST", "/v1/keys", { body: {}, headers: stolen })).toMatchObject({ status: 401, body: { error: "no_key" } });
    expect(await call("DELETE", `/v1/keys/${other.id}`, { headers: stolen })).toMatchObject({ status: 401, body: { error: "no_key" } });
    expect((await ask(other.api_key)).status).toBe(200);
    const own = (await call("GET", "/v1/keys", { headers: stolen })).body.keys.find((k: { last4: string }) => k.last4 === a.key.slice(-4));
    expect((await call("DELETE", `/v1/keys/${own.id}`, { headers: stolen })).status).toBe(200);
    expect((await ask(a.key)).body.error).toBe("bad_key");
  });

  it("stops at ten keys, also in parallel", async () => {
    const a = await joinWeb();
    const all = await Promise.all(Array.from({ length: 14 }, () => call("POST", "/v1/keys", { body: {}, headers: { cookie: a.cookie, ...web } })));
    expect(all.filter((r) => r.status === 201)).toHaveLength(9);
    expect(all.filter((r) => r.status === 409)).toHaveLength(5);
  });

  it("deletes everything at once, not with a key, and gives no second dollar", async () => {
    const me = await joinWeb("gone@example.org");
    const other = await join("stays@example.org");
    await ask(me.key, "acme.com", { headers: { "idempotency-key": "1" } });
    await ask(other.key);
    expect((await call("DELETE", "/v1/account", { headers: bearer(me.key) })).status).toBe(401);
    expect((await call("DELETE", "/v1/account", { headers: { cookie: me.cookie, ...web } })).body).toEqual({ deleted: true });
    expect((await ask(me.key)).status).toBe(401);
    expect((await call("GET", "/app", { headers: { cookie: me.cookie } })).status).toBe(303);
    for (const t of ["accounts", "api_keys", "questions"]) expect(await count(`SELECT COUNT(*) AS n FROM ${t}`), t).toBe(1);
    for (const t of ["sessions", "idempotency", "codes"]) expect(await count(`SELECT COUNT(*) AS n FROM ${t}`), t).toBe(0);
    const { results } = await env.DB.prepare("SELECT * FROM credit_given").all();
    expect(JSON.stringify(results)).not.toContain("gone");

    vi.useFakeTimers({ now: Date.now() + 61_000, toFake: ["Date"] });
    const again = await join("g.one+again@example.org").catch(() => null);
    expect(again?.credit_usd).toBe(1); // dots count outside Gmail: another person
    const back = await join("gone+again@example.org");
    expect(back).toMatchObject({ new_account: true, credit_usd: 0 });
    expect((await ask(back.key)).status).toBe(402);
    await booksAreRight();
  });
});
