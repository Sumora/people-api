import { describe, expect, it, vi } from "vitest";
import { forget, runCron } from "../src/cron";
import { websiteOf } from "../src/website";
import { ANN, NOBODY, ask, bearer, booksAreRight, call, count, env, fakes, join, joinWeb, setCredit, web } from "./help";

const pool = async () => (await env.DB.prepare("SELECT used_micro FROM pool").first<number>("used_micro")) ?? 0;
const later = (ms: number) => vi.useFakeTimers({ now: Date.now() + ms, toFake: ["Date"] });
const own = { "x-search-provider": "linkup", "x-search-key": "sk-mine" };
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("the question", () => {
  it("names somebody for two cents", async () => {
    const { key } = await join();
    const r = await call("POST", "/v1/who", { body: { website: "https://www.Acme.com/about", company: "Acme", country: "us" }, headers: { "x-api-key": key } });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ found: true, name: "Ann Lee", job: "Founder & CEO", sure: "sure", note: null, why: null, website: "acme.com", charged_usd: 0.02, credit_left_usd: 0.98, cached: false });
    expect(Object.keys(r.body)).toEqual(["found", "name", "job", "sure", "source", "sources", "note", "why", "website", "charged_usd", "credit_left_usd", "cached", "request_id", "seconds"]);
    expect(r.body.request_id).toBe(r.headers.get("x-request-id"));
    expect(fakes.asked).toEqual([{ website: "acme.com", company: "Acme", country: "US", pool: true }]);
    expect(fakes.secrets).toEqual([env.FINDER_SECRET]);
    expect(r.headers.get("ratelimit-limit")).toBe("30");
    expect(r.headers.get("ratelimit-remaining")).toBe("29");
    await booksAreRight();
  });

  it("costs nothing for nobody and for trouble", async () => {
    const { key } = await join();
    fakes.finder = () => NOBODY;
    expect((await ask(key)).body).toMatchObject({ found: false, name: null, sure: null, why: "No page names anybody.", charged_usd: 0, credit_left_usd: 1 });
    fakes.finder = () => new Response("{}", { status: 502 });
    expect(await ask(key, "b.com")).toMatchObject({ status: 503, body: { error: "try_again" } });
    fakes.finder = () => { throw new Error("down"); };
    expect((await ask(key, "c.com")).status).toBe(503);
    fakes.finder = () => Response.json({ error: "not_a_website" }, { status: 400 });
    expect(await ask(key, "d.com")).toMatchObject({ status: 400, body: { error: "not_a_website" } });
    for (const odd of ["not json", "[]", '{"level":"sure"}', '{"level":"certain","name":"X"}', "null"]) {
      fakes.finder = () => new Response(odd);
      expect((await ask(key, "e.com")).status, odd).toBe(503);
    }
    expect((await call("GET", "/v1/account", { headers: bearer(key) })).body.credit_left_usd).toBe(1);
    expect(await count("SELECT COUNT(*) AS n FROM ledger WHERE kind = 'question'")).toBe(0);
    await booksAreRight();
  });

  it("does not take an outage of the model or the search for nobody, and does not keep it", async () => {
    const { key } = await join();
    fakes.finder = () => Response.json({ ...NOBODY, trouble: "gemini gave no answer (HTTP 403): key", cost_usd: 0.002 }, { status: 502 });
    const r = await ask(key);
    expect(r).toMatchObject({ status: 503, body: { error: "try_again" } });
    expect(JSON.stringify(r.body)).not.toContain("gemini");
    expect(await pool()).toBe(2_000);
    expect(await count("SELECT COUNT(*) AS n FROM answers")).toBe(0);
    fakes.finder = () => ANN;
    expect((await ask(key)).body).toMatchObject({ found: true, cached: false, credit_left_usd: 0.98 });
    await booksAreRight();
  });

  it("does not trust what the finder read on strangers' pages", async () => {
    const { key } = await join();
    fakes.finder = () => ({ ...ANN, name: "Ann\u0000 Lee", source: "javascript:alert(1)", sources: [{ url: "javascript:alert(1)", title: "x" }, { url: "https://ok.com/", title: 5 }, null], job: "x".repeat(900) });
    const { body } = await ask(key);
    expect(body.source).toBeNull();
    expect(body.sources).toEqual([{ url: "https://ok.com/", title: "" }]);
    expect(body.job).toHaveLength(200);
    expect(body.name).not.toContain("\u0000");
  });

  it("cuts a website out of what people type, and opens nothing itself", async () => {
    const good: [string, string][] = [["acme.com", "acme.com"], ["HTTPS://WWW.Acme.co.uk/x?y#z", "acme.co.uk"], ["shop.acme.com.", "acme.com"], ["acme.myshopify.com", "acme.myshopify.com"], ["github.io", "github.io"], ["müller.de", "xn--mller-kva.de"], ["acme.com:8080", "acme.com"]];
    for (const [given, want] of good) expect(websiteOf(given), given).toBe(want);
    const { key } = await join();
    for (const w of ["", "acme", "localhost", "127.0.0.1", "http://169.254.169.254/latest", "[::1]", "0x7f.1", "2130706433", "co.uk", "ftp://acme.com", "javascript:alert(1)", "a b.com", "user@acme.com", "acme.internal", "x".repeat(600) + ".com"]) {
      expect(await call("POST", "/v1/who", { body: { website: w }, headers: bearer(key) }), w).toMatchObject({ status: 400, body: { error: "not_a_website" } });
    }
    expect(fakes.asked).toHaveLength(0);
    expect(fakes.other).toHaveLength(0);
  });

  it("wants sensible fields, a small body and a key", async () => {
    const { key } = await join();
    const post = (body: unknown, headers = bearer(key) as Record<string, string>) => call("POST", "/v1/who", { body, headers });
    expect((await post({ website: "acme.com", country: "Germany" })).status).toBe(400);
    expect((await post({ website: "acme.com", company: "x".repeat(201) })).status).toBe(400);
    expect((await post({ website: "acme.com", company: { a: 1 } })).status).toBe(400);
    expect((await post("[1]")).status).toBe(400);
    expect((await post("{")).status).toBe(400);
    expect(await post({ website: "acme.com", company: "x".repeat(11_000) })).toMatchObject({ status: 413, body: { error: "too_big" } });
    expect(await post({ website: "acme.com" }, {})).toMatchObject({ status: 401, body: { error: "no_key" } });
    for (const k of ["", "x", `ppl_live_${"a".repeat(40)}`, "ppl_live_' OR 1=1 --"]) expect((await post({ website: "acme.com" }, bearer(k))).body.error).toBe("bad_key");
  });
});

describe("money", () => {
  it("cannot be spent twice by parallel calls", async () => {
    const { key } = await join();
    await setCredit(45_000);
    fakes.finder = async () => (await pause(20), ANN);
    let paid = 0;
    for (let round = 0; round < 3; round++) {
      const all = await Promise.all(Array.from({ length: 8 }, (_, i) => ask(key, `r${round}x${i}.com`)));
      paid += all.filter((r) => r.status === 200).length;
      for (const r of all) expect([200, 402, 429]).toContain(r.status);
      await booksAreRight();
    }
    expect(paid).toBe(2);
    expect((await call("GET", "/v1/account", { headers: bearer(key) })).body.credit_left_usd).toBe(0.005);
    expect(await ask(key)).toMatchObject({ status: 402, body: { error: "credit_used_up", credit_left_usd: 0.005 } });
  });

  it("lets three questions run at once for an account, however many keys it has", async () => {
    const { key, cookie } = await joinWeb();
    const second = (await call("POST", "/v1/keys", { body: {}, headers: { cookie, ...web } })).body.api_key;
    let go = () => {};
    const gate = new Promise<void>((r) => (go = r));
    fakes.finder = async () => (await gate, ANN);
    const running = ["a.com", "b.com", "c.com"].map((w, i) => ask(i % 2 ? second : key, w));
    await vi.waitFor(() => expect(fakes.asked).toHaveLength(3));
    const fourth = await ask(second, "d.com");
    expect(fourth).toMatchObject({ status: 429, body: { error: "slow_down" } });
    expect(fourth.headers.get("retry-after")).toBe("2");
    go();
    expect((await Promise.all(running)).map((r) => r.status)).toEqual([200, 200, 200]);
    expect((await ask(key, "d.com")).status).toBe(200);
  });

  it("allows 30 questions a minute for each key", async () => {
    const { key } = await join();
    vi.useFakeTimers({ now: Math.ceil(Date.now() / 60_000) * 60_000 + 1000, toFake: ["Date"] });
    for (let i = 0; i < 30; i++) expect((await ask(key)).status).toBe(200);
    const r = await ask(key);
    expect(r.status).toBe(429);
    expect(r.headers.get("ratelimit-remaining")).toBe("0");
    expect(Number(r.headers.get("retry-after"))).toBeGreaterThan(50);
  });

  it("gives a stuck reservation back after five minutes, once", async () => {
    const { key } = await join();
    let go = () => {};
    const gate = new Promise<void>((r) => (go = r));
    fakes.finder = async () => (await gate, ANN);
    const lost = ask(key);
    await vi.waitFor(() => expect(fakes.asked).toHaveLength(1));
    const left = async () => (await call("GET", "/v1/account", { headers: bearer(key) })).body.credit_left_usd;
    await runCron(env, "*/5 * * * *");
    expect(await left()).toBe(0.98);
    later(5 * 60_000 + 1000);
    await runCron(env, "*/5 * * * *");
    await runCron(env, "*/5 * * * *");
    expect(await left()).toBe(1);
    go(); // the lost question ends after all: it finds no reservation and takes nothing
    expect((await lost).status).toBe(200);
    expect(await left()).toBe(1);
    await booksAreRight();
  });

  it("does not turn free because of a typing mistake in the vars", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { key } = await join();
    for (const PRICE_WHO_MICRO of ["", "1 cent", "-5", "0.5", undefined]) expect((await ask(key, "acme.com", { env: { PRICE_WHO_MICRO } as never })).status).toBe(500);
    expect(fakes.asked).toHaveLength(0);
  });
});

describe("the daily pool", () => {
  it("books the worst case first and the real cost after", async () => {
    const { key } = await join();
    let during = 0;
    fakes.finder = async () => ((during = await pool()), ANN);
    await ask(key);
    expect(during).toBe(20_000);
    expect(await pool()).toBe(5_000);
    fakes.finder = () => { throw new Error("gone"); };
    await ask(key, "b.com");
    expect(await pool()).toBe(25_000); // cost unknown: the worst case stays
    fakes.finder = () => Response.json({ error: "x", cost_usd: 0.001 }, { status: 500 });
    await ask(key, "c.com");
    expect(await pool()).toBe(26_000);
  });

  it("is never overdrawn by parallel calls, and asks without a search when empty", async () => {
    const people = await Promise.all([join("a@example.org"), join("b@example.org")].map((p) => p));
    fakes.finder = async () => (await pause(20), ANN);
    await Promise.all(people.flatMap((p, i) => [1, 2, 3].map((n) => ask(p.key, `p${i}n${n}.com`, { env: { POOL_USD_PER_DAY: "0.05" } }))));
    expect(fakes.asked.filter((a) => a.pool)).toHaveLength(2);
    expect(fakes.asked.filter((a) => !a.pool)).toHaveLength(4);
  });

  it("says when it fills again, charges nothing, and does not remember that nobody", async () => {
    const { key } = await join();
    const empty = { env: { POOL_USD_PER_DAY: "0" } };
    fakes.finder = (a) => (a.pool ? ANN : NOBODY);
    const r = await ask(key, "acme.com", empty);
    expect(r).toMatchObject({ status: 503, body: { error: "free_pool_empty" } });
    expect(r.body.refills_at).toMatch(/T00:00:00\.000Z$/);
    expect(Date.parse(r.body.refills_at)).toBeGreaterThan(Date.now());
    expect((await ask(key)).body).toMatchObject({ found: true, credit_left_usd: 0.98 });
    fakes.finder = () => ({ ...ANN, name: "Bob Ray", level: "likely" });
    expect((await ask(key, "b.com", empty)).body).toMatchObject({ found: true, name: "Bob Ray", charged_usd: 0.02 });
  });
});

describe("the caller's own search key", () => {
  it("is passed on once, costs little, and leaves no trace", async () => {
    const { key } = await join();
    const r = await ask(key, "acme.com", { headers: own, env: { POOL_USD_PER_DAY: "0" } });
    expect(r.body).toMatchObject({ found: true, charged_usd: 0.005, credit_left_usd: 0.995 });
    expect(fakes.asked[0]).toEqual({ website: "acme.com", search: { provider: "linkup", key: "sk-mine" }, pool: false });
    expect(await count("SELECT COUNT(*) AS n FROM answers")).toBe(0);
    const { results } = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE '_cf%'").all<{ name: string }>();
    for (const t of results) expect(JSON.stringify((await env.DB.prepare(`SELECT * FROM ${t.name}`).all()).results)).not.toContain("sk-mine");
  });

  it("is no way to get kept answers for less", async () => {
    const { key } = await join();
    await ask(key);
    fakes.finder = () => NOBODY;
    expect((await ask(key, "acme.com", { headers: own })).body).toMatchObject({ found: false, cached: false });
    expect(fakes.asked).toHaveLength(2);
  });

  it("must belong to a service on the list, and never be an address to open", async () => {
    const { key } = await join();
    for (const h of [{ "x-search-provider": "searxng", "x-search-key": "http://169.254.169.254/" }, { "x-search-provider": "linkup" }, { "x-search-key": "k" }]) {
      expect((await ask(key, "acme.com", { headers: h as never })).status).toBe(400);
    }
    expect(fakes.asked).toHaveLength(0);
  });
});

describe("kept answers", () => {
  it("cost the same, for 30 days with a name and 3 days without", async () => {
    const { key } = await join();
    await ask(key);
    expect((await ask(key, "www.acme.com/x")).body).toMatchObject({ cached: true, charged_usd: 0.02, credit_left_usd: 0.96 });
    fakes.finder = () => NOBODY;
    await ask(key, "b.com");
    expect((await ask(key, "b.com")).body).toMatchObject({ cached: true, charged_usd: 0 });
    expect(fakes.asked).toHaveLength(2);
    expect((await ask(key, "acme.com&country=DE")).body.cached).toBe(false);
    expect((await ask(key, "acme.com&fresh=1")).body.cached).toBe(false);
    // The finder is told to look again only when somebody asked for that.
    expect(fakes.asked.map((a) => a.fresh)).toEqual([undefined, undefined, undefined, true]);
    later(4 * 86_400_000);
    fakes.asked = [];
    await ask(key, "b.com");
    expect(fakes.asked).toHaveLength(1);
  });

  it("are deleted by the hourly cron, with old logs, codes and sessions", async () => {
    const me = await joinWeb();
    await ask(me.key, "acme.com", { headers: { "idempotency-key": "x" } });
    await forget(env);
    expect(await count("SELECT COUNT(*) AS n FROM answers")).toBe(1);
    later(31 * 86_400_000);
    await runCron(env, "10 * * * *");
    for (const t of ["answers", "questions", "sessions", "idempotency", "codes", "counters"]) expect(await count(`SELECT COUNT(*) AS n FROM ${t}`), t).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM accounts")).toBe(1);
    await booksAreRight();
  });
});

describe("Idempotency-Key", () => {
  const once = (key: string, k: string, website = "acme.com", o: object = {}) => ask(key, website, { ...o, headers: { "idempotency-key": k } });

  it("gives the same answer for 24 hours and charges once", async () => {
    const { key } = await join();
    const a = await once(key, "1");
    const b = await once(key, "1");
    expect(b.body).toEqual(a.body);
    expect(b.headers.get("idempotent-replayed")).toBe("true");
    expect(await once(key, "1", "b.com")).toMatchObject({ status: 422, body: { error: "other_question" } });
    expect((await call("GET", "/v1/account", { headers: bearer(key) })).body.credit_left_usd).toBe(0.98);
    later(86_400_000 + 1000);
    expect((await once(key, "1")).body.credit_left_usd).toBe(0.96);
  });

  it("says 409 while the first is running, and belongs to one account", async () => {
    const [a, b] = [await join("a@example.org"), await join("b@example.org")];
    let go = () => {};
    const gate = new Promise<void>((r) => (go = r));
    fakes.finder = async () => (await gate, ANN);
    const first = once(a.key, "1");
    await vi.waitFor(() => expect(fakes.asked).toHaveLength(1));
    expect(await once(a.key, "1")).toMatchObject({ status: 409, body: { error: "still_running" } });
    go();
    expect((await first).status).toBe(200);
    expect((await once(b.key, "1", "b.com")).status).toBe(200);
  });

  it("does not keep errors", async () => {
    const { key } = await join();
    fakes.finder = () => new Response("", { status: 500 });
    expect((await once(key, "1")).status).toBe(503);
    fakes.finder = () => ANN;
    expect((await once(key, "1")).status).toBe(200);
  });
});

describe("the log and the switch", () => {
  it("shows the last 50 questions of this account, never a name", async () => {
    const [a, b] = [await join("a@example.org"), await join("b@example.org")];
    await ask(a.key);
    await ask(b.key, "other.com");
    const r = await call("GET", "/v1/usage", { headers: bearer(a.key) });
    expect(r.body.questions).toMatchObject([{ kind: "who", website: "acme.com", found: true, charged_usd: 0.02 }]);
    expect(r.text).not.toContain("Ann");
    const { results } = await env.DB.prepare("SELECT * FROM questions").all();
    expect(JSON.stringify(results)).not.toContain("Ann");
  });

  it("turns all off with one var, but not the way out", async () => {
    const me = await joinWeb();
    const off = { API_ON: "off" };
    expect(await ask(me.key, "acme.com", { env: off })).toMatchObject({ status: 503, body: { error: "closed" } });
    expect((await call("POST", "/v1/remove", { body: { website: "acme.com", name: "Ann Lee", email: "a@example.org" }, env: off })).status).toBe(200);
    expect((await call("DELETE", "/v1/account", { headers: { ...web, cookie: me.cookie }, env: off })).status).toBe(200);
  });
});
