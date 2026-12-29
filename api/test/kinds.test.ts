import { describe, expect, it, vi } from "vitest";
import { forget } from "../src/cron";
import type { Env } from "../src/env";
import { ACME, ANN, NEWS, NOBODY, NO_BUYERS, NO_FACTS, NO_NEWS, NO_WORK, SELLER, SHOP, ask, askFor, bearer, booksAreRight, call, count, elsewhere, env, fakes, join, setCredit, signal } from "./help";

const pool = async () => (await env.DB.prepare("SELECT used_micro FROM pool").first<number>("used_micro")) ?? 0;
const misses = async () => (await env.DB.prepare("SELECT n FROM counters WHERE bucket LIKE 'miss:%'").first<number>("n")) ?? 0;
const left = async (key: string) => (await call("GET", "/v1/account", { headers: bearer(key) })).body.credit_left_usd as number;
const later = (ms: number) => vi.useFakeTimers({ now: Date.now() + ms, toFake: ["Date"] });
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const own = { "x-search-provider": "linkup", "x-search-key": "sk-mine" };
const HOUR = 3_600_000;
const leaveOut = (name: string, website = "acme.com") => call("POST", "/v1/remove", { body: { website, name, email: "ann@example.org" }, headers: elsewhere() });

describe("/v1/company", () => {
  it("gives facts with their proof for one cent", async () => {
    const { key } = await join();
    const r = await askFor("company", key, "www.Acme.com&country=us");
    expect(r.status).toBe(200);
    expect(Object.keys(r.body)).toEqual(["found", "facts", "links", "why", "website", "charged_usd", "credit_left_usd", "cached", "request_id", "seconds"]);
    expect(r.body).toMatchObject({ found: true, facts: ACME.facts, links: ACME.links, why: null, website: "acme.com", charged_usd: 0.01, credit_left_usd: 0.99, cached: false });
    expect(fakes.paths).toEqual(["/company"]);
    expect(fakes.asked).toEqual([{ website: "acme.com", country: "US", pool: true }]);
    await booksAreRight();
  });

  it("is free when only the name and links are proved, whatever the finder says", async () => {
    const { key } = await join();
    fakes.finder = () => ({ ...ACME, facts: { name: ACME.facts.name } });
    expect((await askFor("company", key)).body).toMatchObject({ found: false, facts: { name: { value: "Acme" } }, why: "No page proves more than the name.", charged_usd: 0, credit_left_usd: 1 });
    fakes.finder = () => NO_FACTS;
    expect((await askFor("company", key, "b.com")).body).toMatchObject({ found: false, facts: {}, links: {}, why: "No page could be read.", charged_usd: 0 });
  });

  it("lets nothing odd through", async () => {
    const { key } = await join();
    const f = (value: unknown, more: object = {}) => ({ value, source: "https://acme.com/", sure: "sure", ...more });
    fakes.finder = () => ({
      ...ACME,
      facts: {
        name: f("Ac\u0000me"), what: f("x".repeat(900)), industry: f("Software", { source: "javascript:alert(1)" }), customers: f("Dentists", { source: "" }), town: f("Austin", { sure: "certain" }),
        country: f("Germany"), founded: f("2016"), size: f("about 20"), email: f("write to us"), phone: f("+1 512 555 0100"), register: f(5), boss: f("Ann Lee"), address: "Main Street 1", legal_name: null,
      },
      links: { x: "https://x.com/acme", github: "javascript:alert(1)", "<b>": "https://b.com", linkedin: 5 },
    });
    const { body } = await askFor("company", key);
    expect(Object.keys(body.facts)).toEqual(["name", "what", "phone"]);
    expect(body.facts.name.value).not.toContain("\u0000");
    expect(body.facts.what.value).toHaveLength(200);
    expect(body.links).toEqual({ x: "https://x.com/acme" });
    for (const [key2, odd] of Object.entries({ founded: [3000, 12.5, 0], size: ["", "1-10 "], country: ["us", "U"] })) {
      for (const v of odd) {
        fakes.finder = () => ({ ...ACME, facts: { [key2]: f(v) } });
        expect((await askFor("company", key, "acme.com&fresh=1")).body.facts, `${key2} ${v}`).toEqual({});
      }
    }
    for (const odd of ["not json", "[]", "{}", '{"found":"yes"}']) {
      fakes.finder = () => new Response(odd);
      expect((await askFor("company", key, "e.com")).status, odd).toBe(503);
    }
  });

  it("does not name a person who is left out, in a legal name or an address", async () => {
    const { key } = await join();
    await leaveOut("Ann Lee");
    const f = (value: string, source = "https://acme.com/") => ({ value, source, sure: "sure" });
    fakes.finder = () => ({ ...ACME, facts: { name: f("Acme"), legal_name: f("Ann Lee Trading"), email: f("ann.lee@acme.com"), town: f("Austin", "https://acme.com/ann-lee"), industry: f("Software") }, links: { linkedin: "https://www.linkedin.com/in/ann-lee-5", x: "https://x.com/acme" } });
    const r = await askFor("company", key);
    expect(Object.keys(r.body.facts)).toEqual(["name", "industry"]);
    expect(r.body.links).toEqual({ x: "https://x.com/acme" });
    fakes.finder = () => ({ ...ACME, facts: { legal_name: f("Ann Lee Trading") }, links: {} });
    expect((await askFor("company", key, "acme.com&fresh=1")).body).toMatchObject({ found: false, facts: {}, why: "left_out", charged_usd: 0 });
  });
});

describe("/v1/signals", () => {
  it("gives what happened, with date and proof, for two cents", async () => {
    const { key } = await join();
    const r = await askFor("signals", key);
    expect(Object.keys(r.body)).toEqual(["found", "signals", "days", "looked_at", "why", "website", "charged_usd", "credit_left_usd", "cached", "request_id", "seconds"]);
    expect(r.body).toMatchObject({ found: true, signals: NEWS.signals, days: 7, looked_at: NEWS.looked_at, why: null, charged_usd: 0.02, credit_left_usd: 0.98 });
    expect(fakes.paths).toEqual(["/signals"]);
    expect(fakes.asked).toEqual([{ website: "acme.com", days: 7, pool: true }]);
    fakes.finder = () => NO_NEWS;
    expect((await askFor("signals", key, "b.com&days=30")).body).toMatchObject({ found: false, signals: [], days: 30, why: "Nothing happened in these days.", charged_usd: 0 });
    await booksAreRight();
  });

  it("keeps a nothing for a quarter of an hour only, when its own news came too late", async () => {
    const { key } = await join();
    const kept = async (website: string) => (await env.DB.prepare("SELECT (expires_at - ?2) / 60000.0 AS n FROM answers WHERE website = ?1").bind(website, Date.now()).first<{ n: number }>())!.n;
    for (const [website, said, minutes] of [["a.com", { ...NO_NEWS, late: true }, 15], ["b.com", NO_NEWS, 720], ["c.com", { ...NEWS, late: true }, 720]] as const) {
      fakes.finder = () => said;
      expect((await askFor("signals", key, website)).body).not.toHaveProperty("late");
      expect(Math.round(await kept(website))).toBe(minutes);
    }
  });

  it("looks back 1 to 30 days", async () => {
    const { key } = await join();
    for (const days of ["0", "31", "-1", "7.5", "seven", "1e1", " 7"]) expect(await askFor("signals", key, `acme.com&days=${encodeURIComponent(days)}`), days).toMatchObject({ status: 400, body: { error: "bad_request" } });
    for (const days of [0, 31, 7.5, true, [7], {}]) expect((await call("POST", "/v1/signals", { body: { website: "acme.com", days }, headers: bearer(key) })).status, String(days)).toBe(400);
    expect((await call("POST", "/v1/signals", { body: { website: "acme.com", days: 30 }, headers: bearer(key) })).body.days).toBe(30);
    expect(fakes.asked).toHaveLength(1);
  });

  it("lets nothing odd through, and at most ten", async () => {
    const { key } = await join();
    fakes.finder = () => ({
      ...NEWS,
      signals: [
        signal({ kind: "gossip" }), signal({ what: "" }), signal({ date: "yesterday" }), signal({ date: "2026-02-30" }), signal({ date: "2026-12-27T10:00" }), signal({ source: "javascript:alert(1)" }), signal({ sure: "maybe" }), null, "x", [],
        signal({ what: "x".repeat(900), why: 5, title: null }),
      ],
      looked_at: ["news", 5, "", "y".repeat(500)],
    });
    const { body } = await askFor("signals", key);
    expect(body.signals).toHaveLength(2);
    expect(body.signals[0].kind).toBe("other");
    expect(body.signals[1]).toMatchObject({ why: null, title: "" });
    expect(body.signals[1].what).toHaveLength(300);
    expect(body.looked_at).toEqual(["news", "y".repeat(100)]);
    fakes.finder = () => ({ ...NEWS, signals: Array.from({ length: 40 }, () => signal()) });
    expect((await askFor("signals", key, "b.com")).body.signals).toHaveLength(10);
    // The finder says "found", but nothing of it can be used: free.
    fakes.finder = () => ({ ...NEWS, signals: [signal({ source: "" })] });
    expect((await askFor("signals", key, "c.com")).body).toMatchObject({ found: false, charged_usd: 0, why: expect.stringContaining("proof") });
  });

  it("drops what speaks of a person who is left out: in new, kept and repeated answers", async () => {
    const { key } = await join();
    const told = [
      signal({ what: "Ann Lee joins Acme as head of sales." }), signal({ what: "New boss.", title: "Lee, Ann: my first day" }), signal({ why: "Ann Lee's team needs tools." }),
      signal({ source: "https://acme.com/news/ann-lee" }), signal({ source: "https://acme.com/team/ann.lee" }), signal({ what: "Dr. Ánn B. Lee speaks in Austin." }), signal({ what: "Annabel Leeds joins." }), signal(),
    ];
    fakes.finder = () => ({ ...NEWS, signals: told });
    const once = { headers: { "idempotency-key": "1" } };
    expect((await askFor("signals", key, "acme.com", once)).body.signals).toHaveLength(8);
    await leaveOut("Ann Lee");
    expect(await count("SELECT COUNT(*) AS n FROM answers")).toBe(0);
    for (const r of [await askFor("signals", key, "acme.com", once), await askFor("signals", key), await askFor("signals", key)]) {
      expect(r.body.signals.map((s: { what: string }) => s.what)).toEqual(["Annabel Leeds joins.", "Acme looks for five engineers."]);
      expect(r.body.found).toBe(true);
    }
    expect((await askFor("signals", key, "other.com")).body.signals).toHaveLength(8);
    fakes.finder = () => ({ ...NEWS, signals: told.slice(0, 2) });
    expect((await askFor("signals", key, "acme.com&fresh=1")).body).toMatchObject({ found: false, signals: [], why: "left_out", charged_usd: 0 });
    fakes.finder = () => ({ ...NO_NEWS, why: "Only Ann Lee's birthday." });
    expect((await askFor("signals", key, "acme.com&fresh=1")).text).not.toContain("Lee");
  });
});

describe("all kinds", () => {
  it("keep their copies apart, by question and days, each for its own time", async () => {
    const { key } = await join();
    const cached = async (kind: "who" | "company" | "signals", rest = "acme.com") => (await askFor(kind, key, rest)).body.cached as boolean;
    for (const [kind, rest] of [["who"], ["company"], ["signals"], ["signals", "acme.com&days=30"], ["company", "acme.com&country=DE"]] as const) {
      expect(await cached(kind, rest), `${kind} ${rest}`).toBe(false);
      expect(await cached(kind, rest), `${kind} ${rest}`).toBe(true);
    }
    expect(await cached("signals", "acme.com&days=7")).toBe(true);
    later(12 * HOUR + 1000);
    expect(await cached("signals")).toBe(false);
    expect(await cached("company")).toBe(true);
    later(31 * 24 * HOUR);
    await forget(env);
    expect(await count("SELECT COUNT(*) AS n FROM answers")).toBe(0);
    fakes.finder = () => NO_FACTS;
    await cached("company");
    later(2 * 24 * HOUR);
    expect(await cached("company")).toBe(true);
    later(2 * 24 * HOUR);
    expect(await cached("company")).toBe(false);
  });

  it("share one Idempotency-Key space: another question under the same key is refused", async () => {
    const { key } = await join();
    const once = { headers: { "idempotency-key": "1" } };
    const first = await askFor("company", key, "acme.com", once);
    expect((await askFor("company", key, "acme.com", once)).body).toEqual(first.body);
    for (const [kind, rest] of [["who"], ["signals"], ["company", "acme.com&country=DE"]] as const) expect(await askFor(kind, key, rest, once)).toMatchObject({ status: 422, body: { error: "other_question" } });
    expect(await left(key)).toBe(0.99);
    const two = { headers: { "idempotency-key": "2" } };
    await askFor("signals", key, "acme.com", two);
    expect((await askFor("signals", key, "acme.com&days=7", two)).status).toBe(200);
    expect((await askFor("signals", key, "acme.com&days=8", two)).status).toBe(422);
  });

  it("cannot spend the same credit twice, mixed and in parallel", async () => {
    const { key } = await join();
    await setCredit(55_000);
    const usual = fakes.finder;
    fakes.finder = async (a, p) => (await pause(20), usual(a, p));
    const kinds = ["who", "company", "signals"] as const;
    let paid = 0;
    for (let round = 0; round < 4; round++) {
      const all = await Promise.all(Array.from({ length: 9 }, (_, i) => askFor(kinds[i % 3]!, key, `r${round}x${i}.com`)));
      for (const r of all) {
        expect([200, 402, 429]).toContain(r.status);
        if (r.status === 200) paid += Math.round(r.body.charged_usd * 1e6);
      }
      await booksAreRight();
    }
    expect(await left(key)).toBeLessThan(0.01);
    expect(paid + Math.round((await left(key)) * 1e6)).toBe(55_000);
    expect(await count("SELECT COUNT(*) AS n FROM ledger WHERE state = 'reserved'")).toBe(0);
  });

  it("take their own worst case out of the pool", async () => {
    const { key } = await join();
    const usual = fakes.finder;
    const during: Record<string, number> = {};
    for (const kind of ["who", "company", "signals"] as const) {
      const before = await pool();
      fakes.finder = async (a, p) => ((during[kind] = (await pool()) - before), usual(a, p));
      await askFor(kind, key);
    }
    expect(during).toEqual({ who: 20_000, company: 10_000, signals: 20_000 });
    expect(await pool()).toBe(5_000 + 3_000 + 8_000);
    for (const [kind, worst] of [["company", 10_000], ["signals", 20_000]] as const) {
      const before = await pool();
      fakes.finder = () => { throw new Error("gone"); };
      expect((await askFor(kind, key, "b.com")).status).toBe(503);
      expect(await pool()).toBe(before + worst);
    }
  });

  it("cost the same half a cent with an own search key, and leave no copy", async () => {
    const { key } = await join();
    for (const kind of ["who", "company", "signals"] as const) expect((await askFor(kind, key, "acme.com", { headers: own })).body).toMatchObject({ found: true, charged_usd: 0.005 });
    expect(await left(key)).toBe(0.985);
    expect(await count("SELECT COUNT(*) AS n FROM answers")).toBe(0);
    expect(fakes.asked.every((a) => !a.pool && a.search?.key === "sk-mine")).toBe(true);
  });

  it("say when the pool is empty, and show the log and the prices", async () => {
    const { key } = await join();
    const empty = { env: { POOL_USD_PER_DAY: "0" } };
    fakes.finder = (_, p) => (p === "/company" ? NO_FACTS : NO_NEWS);
    expect((await askFor("company", key, "a.com", empty)).body.error).toBe("free_pool_empty");
    expect((await askFor("signals", key, "a.com", empty)).body.error).toBe("free_pool_empty");
    fakes.reset();
    await askFor("company", key);
    expect((await call("GET", "/v1/usage", { headers: bearer(key) })).body.questions).toMatchObject([{ kind: "company", website: "acme.com", found: true, charged_usd: 0.01 }]);
    expect((await call("GET", "/v1/account", { headers: bearer(key), env: { PRICE_SIGNALS_MICRO: "30000" } })).body.prices_usd).toEqual({ who: 0.02, company: 0.01, signals: 0.03, buyers: 0.005 });
  });
});

describe("questions that find nothing", () => {
  const few: { env: Partial<Env> } = { env: { FREE_MISSES_PER_DAY: "2" } };

  it("are free only so often a day at the cost of the pool", async () => {
    const [a, b] = [await join("a@example.org"), await join("b@example.org")];
    fakes.finder = (_, p) => ({ "/find": NOBODY, "/company": NO_FACTS, "/signals": NO_NEWS, "/buyers": NO_BUYERS, "/seller": SELLER, "/collect": NO_WORK })[p];
    expect((await askFor("who", a.key, "a.com", few)).status).toBe(200);
    expect((await askFor("company", a.key, "a.com", few)).status).toBe(200);
    const r = await askFor("signals", a.key, "a.com", few);
    expect(r).toMatchObject({ status: 429, body: { error: "free_misses_used_up", refills_at: expect.stringMatching(/T00:00:00\.000Z$/) } });
    expect(r.body.message).toContain("only 2 times a day");
    expect(r.body.message).toContain("X-Search-Key");
    expect(r.body.message).not.toContain("bought credit");
    expect(Number(r.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await askFor("signals", a.key, "a.com", { env: { ...few.env, ...SHOP } })).body.message).toContain("bought credit");
    expect(fakes.asked).toHaveLength(2);
    // Kept answers, an own search key and other accounts go on.
    expect((await askFor("who", a.key, "a.com", few)).body.cached).toBe(true);
    expect((await askFor("signals", a.key, "a.com", { ...few, headers: own })).status).toBe(200);
    expect((await askFor("signals", b.key, "a.com", few)).status).toBe(200);
    expect(await left(a.key)).toBe(1);
    later(24 * HOUR);
    expect((await askFor("signals", a.key, "z.com", few)).status).toBe(200);
  });

  it("do not count when something was found, when it cost nothing, or when the pool did not pay", async () => {
    const { key } = await join();
    await ask(key, "a.com");
    fakes.finder = () => Response.json({ cost_usd: 0, trouble: "down" }, { status: 502 });
    await ask(key, "b.com");
    fakes.finder = () => Response.json({ error: "not_a_website" }, { status: 400 });
    await ask(key, "c.com");
    fakes.finder = () => NOBODY;
    await ask(key, "d.com", { env: { POOL_USD_PER_DAY: "0" } });
    await ask(key, "d.com", { headers: own });
    expect(await misses()).toBe(0);
    await env.DB.prepare("UPDATE accounts SET search_micro = 1000000").run();
    await ask(key, "e.com");
    expect(await misses()).toBe(0);
    // But a website that holds the finder until its time is over costs the pool the worst case.
    await env.DB.prepare("UPDATE accounts SET search_micro = 0").run();
    fakes.finder = () => { throw new Error("too slow"); };
    await ask(key, "f.com");
    expect(await misses()).toBe(1);
  });

  it("cannot slip through in parallel", async () => {
    const { key } = await join();
    fakes.finder = async () => (await pause(20), NOBODY);
    for (let round = 0; round < 3; round++) await Promise.all([1, 2, 3].map((n) => ask(key, `r${round}n${n}.com`, { env: { FREE_MISSES_PER_DAY: "4" } })));
    expect(fakes.asked).toHaveLength(4);
    expect(await misses()).toBe(4);
    fakes.finder = () => ANN;
    expect((await ask(key, "last.com")).status).toBe(200); // one more place today with the usual 15
    expect(await misses()).toBe(4);
  });
});

describe("code mails", () => {
  it("stop for everybody at the daily limit", async () => {
    const o = { env: { CODE_MAILS_PER_DAY: "2" } };
    const send = (n: number) => call("POST", "/v1/signup", { body: { email: `p${n}@example.org` }, headers: elsewhere(), ...o });
    expect([(await send(1)).status, (await send(1)).status, (await send(2)).status]).toEqual([202, 429, 202]); // a refused one does not count
    const r = await send(3);
    expect(r).toMatchObject({ status: 429, body: { error: "slow_down" } });
    expect(Number(r.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(fakes.mails).toHaveLength(2);
  });
});
