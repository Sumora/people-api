import { describe, expect, it } from "vitest";
import { ANN, BUYERS, NO_BUYERS, SELLER, SHOP, askFor, bearer, booksAreRight, buyer, call, elsewhere, env, fakes, join, setCredit } from "./help";

/** One price for each company in the answer. It chooses from the pool of events (events.test.ts). */
const PRICE = 5_000;
const WORST = 36_000;
const own = { "x-search-provider": "linkup", "x-search-key": "sk-mine" };
const used = async (column = "used_micro") => (await env.DB.prepare(`SELECT ${column} AS n FROM pool`).first<number>("n")) ?? 0;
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
    // First the seller, then the choice, with what is known of the seller and the events that could fit.
    expect(fakes.paths).toEqual(["/seller", "/buyers"]);
    expect(fakes.asked).toEqual([{ website: "acme.com", pool: true }, { website: "acme.com", days: 14, pool: true, kept: SELLER.kept, events: [] }]);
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
    // For her company only: the other one can have another Ann Lee. The kept copy speaks of her, so it is gone.
    await leaveOut("Ann Lee", "brightsmile.com");
    expect((await askFor("buyers", key)).body).toMatchObject({ cached: false, companies: [{ company: "Molar" }], charged_usd: 0.005 });
    await leaveOut("Ann Lee", "acme.com");
    expect((await askFor("buyers", key, "acme.com&fresh=1", { env: roomy })).body).toMatchObject({ found: false, companies: [], why: "left_out", charged_usd: 0 });
  });
});

describe("the money of a question for buyers", () => {
  it("is held for ten companies and settled for those that are named", async () => {
    const { key } = await join();
    let during = 0;
    fakes.finder = async (_, path) => ((during = await left(key)), path === "/seller" ? SELLER : BUYERS);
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

  it("says wait, not used up, to another question while the credit is only held", async () => {
    const { key } = await join();
    await setCredit(50_000);
    let second: Awaited<ReturnType<typeof askFor>> | null = null;
    fakes.finder = async (_, path) => {
      if (path === "/buyers") second = await askFor("who", key);
      return path === "/seller" ? SELLER : path === "/find" ? ANN : BUYERS;
    };
    await askFor("buyers", key);
    expect(second).toMatchObject({ status: 429, body: { error: "slow_down", message: expect.stringMatching(/still running/) } });
    expect(Number(second!.headers.get("retry-after"))).toBeGreaterThan(0);
    // Afterwards there is enough, and when there is not, it says so.
    expect((await askFor("who", key)).status).toBe(200);
    await setCredit(10_000);
    fakes.finder = async (_, path) => {
      if (path === "/buyers") second = await askFor("who", key);
      return path === "/seller" ? SELLER : path === "/find" ? ANN : BUYERS;
    };
    await askFor("buyers", key, "b.com");
    expect(second).toMatchObject({ status: 402, body: { error: "credit_used_up" } });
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
    fakes.finder = (_, path) => (path === "/seller" ? SELLER : { ...BUYERS, searches: 3, cost_usd: 0.015 });
    expect((await askFor("buyers", key, "acme.com", { headers: own, env: { OWN_KEY_PRICE_MICRO: "3000" } })).body.charged_usd).toBe(0.006);
    expect(await used()).toBe(0);
    expect(await used("model_micro")).toBe(6_000); // both steps
  });

  it("takes its worst case out of the pool, and settles for what both steps have cost", async () => {
    const { key } = await join();
    let during = 0;
    fakes.finder = async (_, path) => ((during = await used()), path === "/seller" ? SELLER : BUYERS);
    await askFor("buyers", key);
    expect(during).toBe(WORST);
    expect(await used()).toBe(6_000);
    // The seller is known now: only the choice is paid for.
    await askFor("buyers", key, "acme.com&fresh=1");
    expect(await used()).toBe(10_000);
  });

  it("has the same free limits as the other questions", async () => {
    const { key } = await join();
    const o = { env: { FREE_MISSES_PER_DAY: "2" } };
    fakes.finder = (_, path) => (path === "/seller" ? SELLER : NO_BUYERS);
    for (const w of ["a.com", "b.com"]) expect((await askFor("buyers", key, w, o)).status).toBe(200);
    expect(await askFor("buyers", key, "c.com", o)).toMatchObject({ status: 429, body: { error: "free_misses_used_up" } });
    const tryIt = (website: string) => call("POST", "/try", { body: { ask: "buyers", website }, headers: { origin: "https://api.test" } });
    fakes.reset();
    const r = await tryIt("acme.com");
    expect(r.body).toMatchObject({ found: true, days: 14, companies: BUYERS.companies });
    expect(r.body).not.toHaveProperty("charged_usd");
    expect(r.body).not.toHaveProperty("kept");
    expect((await tryIt("other.com")).status).toBe(200);
  });

  it("is paid out of the purse of somebody who has bought credit", async () => {
    const { key } = await join();
    await env.DB.prepare("UPDATE accounts SET search_micro = 400000").run();
    const o = { env: { ...SHOP, POOL_USD_PER_DAY: "0" } };
    expect((await askFor("buyers", key, "acme.com", o)).status).toBe(200);
    expect(await env.DB.prepare("SELECT search_micro AS n FROM accounts").first<number>("n")).toBe(394_000);
    expect(fakes.asked.at(-1)).toMatchObject({ pool: true, paid: true });
    expect(await used()).toBe(0);
  });
});
