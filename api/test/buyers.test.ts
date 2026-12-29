import { describe, expect, it, vi } from "vitest";
import { BUYERS, NEWS, NO_BUYERS, SHOP, ask, askFor, bearer, booksAreRight, buyer, call, count, elsewhere, env, fakes, join, setCredit } from "./help";

/** The dear question: one price for each company in the answer, and many searches before it. */
const PRICE = 5_000;
const WORST = 250_000;
const own = { "x-search-provider": "linkup", "x-search-key": "sk-mine" };
const used = async (column = "used_micro") => (await env.DB.prepare(`SELECT ${column} AS n FROM pool`).first<number>("n")) ?? 0;
const counter = async (like: string) => (await env.DB.prepare("SELECT n FROM counters WHERE bucket LIKE ?1").bind(like).first<number>("n")) ?? 0;
const left = async (key: string) => Math.round((await call("GET", "/v1/account", { headers: bearer(key) })).body.credit_left_usd * 1e6);
const many = (n: number) => ({ ...BUYERS, companies: Array.from({ length: n }, (_, i) => buyer({ company: `Firm ${i}`, website: `firm${i}.com` })) });
const leaveOut = (name: string, website: string) => call("POST", "/v1/remove", { body: { website, name, email: "a@example.org" }, headers: elsewhere() });
const roomy = { ACCOUNT_POOL_USD_PER_DAY: "2", POOL_USD_PER_DAY: "100" };

describe("/v1/buyers", () => {
  it("costs half a cent for each company where its price is missing, and breaks nothing", async () => {
    const { key } = await join();
    const o = { env: { PRICE_BUYERS_MICRO: undefined } };
    expect((await askFor("buyers", key, "acme.com", o)).body.charged_usd).toBe(0.01);
    for (const page of ["/", "/docs", "/llms.txt", "/openapi.json"]) expect((await call("GET", page, o)).status, page).toBe(200);
    expect((await call("GET", "/v1/account", { ...o, headers: bearer(key) })).body.prices_usd.buyers).toBe(0.005);
  });

  it("names companies with day, reason and proof, and takes half a cent for each", async () => {
    const { key } = await join();
    const r = await askFor("buyers", key);
    expect(Object.keys(r.body)).toEqual(["found", "seller", "companies", "days", "looked_at", "why", "website", "charged_usd", "credit_left_usd", "cached", "request_id", "seconds"]);
    expect(r.body).toMatchObject({ found: true, seller: BUYERS.seller, companies: BUYERS.companies, days: 14, why: null, charged_usd: 0.01, credit_left_usd: 0.99 });
    expect(fakes.paths).toEqual(["/buyers"]);
    expect(fakes.asked).toEqual([{ website: "acme.com", days: 14, pool: true }]);
    // A copy costs the same.
    expect((await askFor("buyers", key)).body).toMatchObject({ cached: true, charged_usd: 0.01, credit_left_usd: 0.98 });
    fakes.finder = () => many(5);
    expect((await askFor("buyers", key, "five.com", { env: roomy })).body.charged_usd).toBe(0.025);
    expect((await call("GET", "/v1/usage", { headers: bearer(key) })).body.questions[0]).toMatchObject({ kind: "buyers", found: true, charged_usd: 0.025 });
    await booksAreRight();
  });

  it("is free when nobody is named", async () => {
    const { key } = await join();
    fakes.finder = () => NO_BUYERS;
    expect((await askFor("buyers", key)).body).toMatchObject({ found: false, companies: [], why: NO_BUYERS.why, charged_usd: 0, credit_left_usd: 1 });
    await booksAreRight();
  });

  it("looks back 1 to 30 days", async () => {
    const { key } = await join();
    for (const days of ["0", "31", "seven"]) expect(await askFor("buyers", key, `acme.com&days=${days}`)).toMatchObject({ status: 400, body: { error: "bad_request" } });
    expect((await askFor("buyers", key, "acme.com&days=30")).body.days).toBe(30);
  });

  it("lets nothing odd through, names a company once, and at most ten", async () => {
    const { key } = await join();
    fakes.finder = () => ({
      ...BUYERS,
      seller: { website: "evil.com", what: 5, buyers: "Dentists, call bob@acme.com" },
      companies: [
        buyer({ company: "" }), buyer({ website: "no website" }), buyer({ website: "acme.com" }), buyer({ what: null }), buyer({ why: "" }), buyer({ date: "2026-02-30" }), buyer({ source: "javascript:alert(1)" }), buyer({ sure: "maybe" }), null, "x",
        buyer({ kind: "gossip", website: "https://www.one.com/about", what: "x".repeat(900) }), buyer({ website: "one.com" }),
      ],
    });
    const { body } = await askFor("buyers", key);
    expect(body.seller).toEqual({ website: "acme.com", what: null, buyers: "Dentists, call" });
    expect(body.companies).toHaveLength(1);
    expect(body.companies[0]).toMatchObject({ website: "one.com", kind: "other" });
    expect(body.companies[0].what).toHaveLength(300);
    expect(body.charged_usd).toBe(0.005);
    fakes.finder = () => many(40);
    expect((await askFor("buyers", key, "b.com", { env: roomy })).body).toMatchObject({ companies: { length: 10 }, charged_usd: 0.05 });
    fakes.finder = () => ({ ...BUYERS, companies: [buyer({ source: "" })] });
    expect((await askFor("buyers", key, "c.com", { env: roomy })).body).toMatchObject({ found: false, charged_usd: 0, why: expect.stringContaining("proved") });
  });

  it("drops a company whose person is left out, there or at the seller, and does not charge for it", async () => {
    const { key } = await join();
    const told = { ...BUYERS, companies: [buyer({ why: "Ann Lee's team needs it." }), buyer({ company: "Molar", website: "molar.com", title: "Ann Lee opens a practice" })] };
    fakes.finder = () => told;
    expect((await askFor("buyers", key)).body.companies).toHaveLength(2);
    // For her company only: the other one can have another Ann Lee. The kept copy is looked through again.
    await leaveOut("Ann Lee", "brightsmile.com");
    expect((await askFor("buyers", key)).body).toMatchObject({ cached: true, companies: [{ company: "Molar" }], charged_usd: 0.005 });
    await leaveOut("Ann Lee", "acme.com");
    expect((await askFor("buyers", key, "acme.com&fresh=1", { env: roomy })).body).toMatchObject({ found: false, companies: [], why: "left_out", charged_usd: 0 });
  });
});

describe("the money of the dear question", () => {
  it("is held for ten companies and settled for those that are named", async () => {
    const { key } = await join();
    let during = 0;
    fakes.finder = async () => ((during = await left(key)), BUYERS);
    await askFor("buyers", key);
    expect(during).toBe(1_000_000 - 10 * PRICE);
    expect(await left(key)).toBe(1_000_000 - 2 * PRICE);
    fakes.finder = () => { throw new Error("gone"); };
    expect((await askFor("buyers", key, "b.com", { env: roomy })).status).toBe(503);
    expect(await left(key)).toBe(1_000_000 - 2 * PRICE);
    await booksAreRight();
  });

  it("never goes below zero: little credit is enough for one company, less is not", async () => {
    const { key } = await join();
    await setCredit(12_000);
    fakes.finder = () => many(9);
    expect((await askFor("buyers", key)).body).toMatchObject({ charged_usd: 0.012, credit_left_usd: 0 });
    await setCredit(PRICE - 1);
    expect(await askFor("buyers", key, "b.com")).toMatchObject({ status: 402, body: { error: "credit_used_up" } });
  });

  it("cannot spend the same credit twice in parallel", async () => {
    const { key } = await join();
    await setCredit(60_000);
    fakes.finder = async () => (await new Promise((r) => setTimeout(r, 20)), many(9));
    const all = await Promise.all(["c", "d", "e"].map((s) => askFor("buyers", key, `${s}.com`, { env: { ...roomy, FREE_MISSES_PER_DAY: "100" } })));
    const paid = all.reduce((sum, r) => sum + Math.round((r.body.charged_usd ?? 0) * 1e6), 0);
    expect(paid).toBeGreaterThan(0);
    expect((await left(key)) + paid).toBe(60_000);
    await booksAreRight();
  });

  it("costs less for each company with an own search key that was used", async () => {
    const { key } = await join();
    expect((await askFor("buyers", key, "acme.com", { headers: own, env: { OWN_KEY_PRICE_MICRO: "3000" } })).body.charged_usd).toBe(0.006);
    expect(await used()).toBe(0);
    expect(await used("model_micro")).toBe(40_000);
  });

  it("takes its worst case out of the pool, and one account no more of it than before", async () => {
    const { key } = await join();
    let during = 0;
    fakes.finder = async () => ((during = await used()), BUYERS);
    await askFor("buyers", key);
    expect(during).toBe(WORST);
    expect(await used()).toBe(150_000);
    // 30 cents a day for one account: half are gone, and the next one could cost 25.
    const r = await askFor("buyers", key, "b.com");
    expect(r).toMatchObject({ status: 429, body: { error: "free_share_used_up" } });
    expect(r.body.message).toContain("one or two");
    expect(await used()).toBe(150_000);
    // The usual questions go on, and what was refused has left nothing behind.
    fakes.reset();
    expect((await ask(key, "b.com")).status).toBe(200);
    expect(await counter("miss:%")).toBe(0);
    expect(await counter("dear:searches")).toBe(150_000);
  });

  it("leaves half of the pool to the other questions, and does not ask in vain", async () => {
    const o = { env: { POOL_USD_PER_DAY: "1" } };
    const people = await Promise.all([1, 2, 3, 4].map((n) => join(`p${n}@example.org`)));
    const said = [];
    for (const p of people) said.push(await askFor("buyers", p.key, `${p.key.slice(-6)}.com`, o));
    // 15 cents each, and 25 have to be there: after two of them 20 of the 50 cents are left.
    expect(said.map((r) => r.status)).toEqual([200, 200, 503, 503]);
    expect(said[2]!.body).toMatchObject({ error: "free_pool_empty", message: expect.stringContaining("cannot be answered without them") });
    expect(fakes.asked).toHaveLength(2);
    expect(await used("model_micro")).toBe(0);
    fakes.reset();
    expect((await ask(people[3]!.key, "x.com", o)).status).toBe(200);
    // What was not taken in the end was given back.
    expect(await counter("dear:searches")).toBe(300_000);
    expect(await count("SELECT COUNT(*) AS n FROM counters WHERE bucket LIKE 'miss:%' AND n > 0")).toBe(0);
  });

  it("counts as many when it finds nothing", async () => {
    const { key } = await join();
    fakes.finder = () => ({ ...NO_BUYERS, cost_usd: 0.05 });
    const o = { env: { ...roomy, FREE_MISSES_PER_DAY: "30" } };
    expect((await askFor("buyers", key, "a.com", o)).status).toBe(200);
    expect(await counter("miss:%")).toBe(13);
    expect((await askFor("buyers", key, "b.com", o)).status).toBe(200);
    const r = await askFor("buyers", key, "c.com", o);
    expect(r).toMatchObject({ status: 429, body: { error: "free_misses_used_up", message: expect.stringContaining("counts as 13") } });
    fakes.reset();
    expect((await ask(key, "c.com", o)).status).toBe(200);
  });

  it("cannot empty the pot of our model with own search keys", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { key } = await join();
    fakes.finder = () => ({ ...NO_BUYERS, model_usd: 0.05 });
    const o = { headers: own, env: { OWN_KEY_MISSES_PER_DAY: "100", MODEL_USD_PER_DAY: "10" } };
    const said = [];
    for (let i = 0; i < 8; i++) said.push((await askFor("buyers", key, `s${i}.com`, o)).status);
    expect(said).toEqual([200, 200, 200, 200, 200, 200, 429, 429]); // 15 places each
    expect(await used("model_micro")).toBe(300_000); // no more than 100 of the usual ones could cost
    const other = await join();
    fakes.finder = () => ({ ...BUYERS, model_usd: 0.05 });
    const small = { headers: own, env: { MODEL_USD_PER_DAY: "0.7" } };
    expect(await askFor("buyers", other.key, "x.com", small)).toMatchObject({ status: 503, body: { error: "free_pool_empty" } }); // its half is gone
    fakes.reset();
    expect((await askFor("signals", other.key, "x.com", small)).status).toBe(200);
  });

  it("is paid out of the purse of somebody who has bought credit", async () => {
    const { key } = await join();
    await env.DB.prepare("UPDATE accounts SET search_micro = 400000").run();
    const o = { env: { ...SHOP, POOL_USD_PER_DAY: "0" } };
    expect((await askFor("buyers", key, "acme.com", o)).status).toBe(200);
    expect(await env.DB.prepare("SELECT search_micro AS n FROM accounts").first<number>("n")).toBe(250_000);
    expect(fakes.asked[0]).toMatchObject({ pool: true, paid: true });
    expect(await used()).toBe(0);
  });
});

describe("the dear question without an account", () => {
  const from = { origin: "https://api.test" };
  const tryIt = (kind: string, website: string, headers: Record<string, string> = {}, vars: object = {}) => call("POST", "/try", { body: { ask: kind, website }, headers: { ...from, ...headers }, env: vars });

  it("goes once a day for a network, beside a few of the usual ones", async () => {
    expect((await tryIt("who", "a.com")).status).toBe(200);
    const r = await tryIt("buyers", "acme.com");
    expect(r.body).toMatchObject({ found: true, days: 14, companies: BUYERS.companies });
    expect(r.body).not.toHaveProperty("charged_usd");
    expect(await tryIt("buyers", "b.com")).toMatchObject({ status: 429, body: { error: "tries_used_up", message: expect.stringContaining("once a day") } });
    for (const w of ["b.com", "c.com", "d.com"]) expect((await tryIt("who", w)).status).toBe(200);
    expect((await tryIt("who", "e.com")).status).toBe(429);
  });

  it("leaves half of the guests' part to the others", async () => {
    const vars = { TRY_USD_PER_DAY: "0.60" };
    expect((await tryIt("buyers", "a.com", elsewhere(), vars)).status).toBe(200);
    expect((await tryIt("buyers", "b.com", elsewhere(), vars)).status).toBe(429);
    fakes.finder = () => NEWS;
    expect((await tryIt("signals", "b.com", elsewhere(), vars)).status).toBe(200);
  });
});
