import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env";
import { ANN, NOBODY, SHOP, ask, bearer, booksAreRight, call, count, elsewhere, env, fakes, join, setCredit } from "./help";

/** What a question may cost us, and who pays: nothing here may be free for the caller without an end. */
const own = { "x-search-provider": "linkup", "x-search-key": "sk-mine" };
const n = async (sql: string) => (await env.DB.prepare(sql).first<number>("n")) ?? 0;
const pool = () => n("SELECT used_micro AS n FROM pool");
const model = () => n("SELECT model_micro AS n FROM pool");
const taken = (bucket: string) => n(`SELECT COALESCE(SUM(n), 0) AS n FROM counters WHERE bucket LIKE '${bucket}:%'`);
const purse = () => n("SELECT MAX(search_micro) AS n FROM accounts");
const left = async (key: string) => (await call("GET", "/v1/account", { headers: bearer(key) })).body.credit_left_usd as number;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
let tick = 0;
/** Asks again and again, two seconds apart, so that the limit for each minute is not in the way. */
async function many(times: number, one: (i: number) => ReturnType<typeof ask>) {
  const seen: string[] = [];
  const noon = Math.floor(Date.now() / 86_400_000) * 86_400_000 + 43_200_000;
  for (let i = 0; i < times; i++) {
    vi.useFakeTimers({ now: noon + tick++ * 2_500, toFake: ["Date"] });
    const r = await one(i);
    seen.push(r.status === 200 ? (r.body.found ? "found" : (r.body.why ?? "nothing")) : r.body.error);
  }
  return seen;
}
const times = (seen: string[], what: string) => seen.filter((s) => s === what).length;

beforeEach(() => void (tick = 0));
beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => {}));

describe("an own search key", () => {
  it("costs us only the model, and that comes out of a pot with an end", async () => {
    const { key } = await join();
    let during = 0;
    fakes.finder = async () => ((during = await model()), { ...ANN, cost_usd: 0.013, model_usd: 0.003 });
    expect((await ask(key, "a.com", { headers: own })).body).toMatchObject({ found: true, charged_usd: 0.005 });
    expect([during, await model(), await pool()]).toEqual([4_000, 3_000, 0]);
    // Not said what the model cost: the worst case stays.
    fakes.finder = () => ({ ...ANN, model_usd: undefined });
    await ask(key, "b.com", { headers: own });
    expect(await model()).toBe(7_000);
    const r = await ask(key, "c.com", { headers: own, env: { MODEL_USD_PER_DAY: "0.01" } });
    expect(r).toMatchObject({ status: 503, body: { error: "free_pool_empty", refills_at: expect.stringMatching(/T00:00:00\.000Z$/) } });
    expect(r.body.message).toContain("language model");
    expect(r.body.message).not.toContain("X-Search-Key");
    expect(fakes.asked).toHaveLength(2);
    expect(await taken("ownmiss")).toBe(0);
    await booksAreRight();
  });

  it("may find nothing 100 times a day", async () => {
    const { key } = await join();
    fakes.finder = () => ({ ...NOBODY, cost_usd: 0.006, model_usd: 0.002 });
    const seen = await many(5, (i) => ask(key, `n${i}.com`, { headers: own, env: { OWN_KEY_MISSES_PER_DAY: "3" } }));
    expect(seen).toEqual([...Array(3).fill("No page names anybody."), "free_misses_used_up", "free_misses_used_up"]);
    expect(env.OWN_KEY_MISSES_PER_DAY).toBe("100");
    expect(await taken("ownmiss")).toBe(3);
    expect(await taken("miss")).toBe(0);
    expect(await model()).toBe(6_000);
  });

  it("makes an answer cheaper only when it was used", async () => {
    const { key } = await join();
    fakes.finder = () => ({ ...ANN, searches: 0, cost_usd: 0.004, model_usd: 0.004 });
    expect((await ask(key, "a.com", { headers: own })).body).toMatchObject({ found: true, charged_usd: 0.02, credit_left_usd: 0.98 });
    fakes.finder = () => ({ ...ANN, searches: undefined });
    expect((await ask(key, "b.com", { headers: own })).body.charged_usd).toBe(0.02);
    fakes.finder = () => ANN;
    expect((await ask(key, "c.com", { headers: own })).body.charged_usd).toBe(0.005);
    await booksAreRight();
  });

  it("still works with the last cent, and never costs more than is there", async () => {
    const { key } = await join();
    await setCredit(10_000);
    expect((await ask(key, "d.com", { headers: own })).body).toMatchObject({ charged_usd: 0.005, credit_left_usd: 0.005 });
    expect(await ask(key, "e.com")).toMatchObject({ status: 402, body: { error: "credit_used_up", message: expect.stringContaining("half a cent") } });
    fakes.finder = () => ({ ...ANN, searches: 0 });
    expect((await ask(key, "e.com", { headers: own })).body).toMatchObject({ charged_usd: 0.005, credit_left_usd: 0 });
    expect(await ask(key, "f.com", { headers: own })).toMatchObject({ status: 402 });
    await booksAreRight();
  });

  it("that the search service refuses is a clear error, and free", async () => {
    const { key } = await join();
    fakes.finder = () => Response.json({ error: "search_key_refused", message: "linkup said 401" }, { status: 400 });
    const r = await ask(key, "a.com", { headers: own });
    expect(r).toMatchObject({ status: 400, body: { error: "search_key_refused" } });
    expect(r.text).not.toContain("sk-mine");
    expect([await left(key), await model(), await taken("ownmiss")]).toEqual([1, 0, 0]);
    // The finder read the website first, and says what that cost: then it counts.
    fakes.finder = () => Response.json({ error: "search_key_refused", cost_usd: 0.002, model_usd: 0.002, searches: 0 }, { status: 400 });
    await ask(key, "a.com", { headers: own });
    expect([await left(key), await model(), await taken("ownmiss")]).toEqual([1, 2_000, 1]);
  });

  it("of a buyer takes the model out of what they paid, not out of the pot of all", async () => {
    const { key } = await join();
    await env.DB.prepare("UPDATE accounts SET search_micro = 8500000").run();
    expect((await ask(key, "a.com", { headers: own, env: { MODEL_USD_PER_DAY: "0" } })).body.found).toBe(true);
    expect([await purse(), await model()]).toEqual([8_498_000, 0]);
    expect(fakes.asked[0]!.pool).toBe(false);
  });
});

describe("an empty pool", () => {
  it("still reads the website, but the model has a pot and the misses a limit", async () => {
    const { key } = await join();
    const o: { env: Partial<Env> } = { env: { POOL_USD_PER_DAY: "0", OWN_KEY_MISSES_PER_DAY: "4" } };
    fakes.finder = () => ({ ...NOBODY, searches: 0, cost_usd: 0.003, model_usd: 0.003 });
    const seen = await many(6, (i) => ask(key, `n${i}.com`, o));
    expect(seen).toEqual([...Array(4).fill("free_pool_empty"), "free_misses_used_up", "free_misses_used_up"]);
    expect([fakes.asked.length, await model(), await taken("miss"), await taken("share")]).toEqual([4, 12_000, 0, 0]);
    const other = await join();
    const r = await ask(other.key, "x.com", { env: { POOL_USD_PER_DAY: "0", MODEL_USD_PER_DAY: "0.012" } });
    expect(r).toMatchObject({ status: 503, body: { error: "free_pool_empty" } });
    expect(r.body.message).not.toContain("X-Search-Key"); // it would not work either
    expect(fakes.asked).toHaveLength(4);
  });

  it("does not let parallel questions overdraw the pot for the model", async () => {
    const people = [await join(), await join(), await join()];
    fakes.finder = async () => (await pause(20), { ...ANN, searches: 0 });
    await Promise.all(people.flatMap((p, i) => [1, 2, 3].map((k) => ask(p.key, `p${i}k${k}.com`, { env: { POOL_USD_PER_DAY: "0", MODEL_USD_PER_DAY: "0.017" } }))));
    expect(fakes.asked).toHaveLength(4);
  });
});

describe("a question that cost something and is not paid is a miss", () => {
  it("also when the person is left out: nobody can empty the pool with it", async () => {
    const { key } = await join();
    await call("POST", "/v1/remove", { body: { website: "acme.com", name: "Ann Lee", email: "x@example.org" }, headers: elsewhere() });
    fakes.finder = () => ({ ...ANN, cost_usd: 0.013 });
    const seen = await many(20, () => ask(key, "acme.com&fresh=1"));
    expect([times(seen, "left_out"), times(seen, "free_misses_used_up")]).toEqual([15, 5]);
    expect(fakes.asked).toHaveLength(15);
    expect(await left(key)).toBe(1);
  });

  it("also when the finder breaks off after it searched", async () => {
    const { key } = await join();
    fakes.finder = () => Response.json({ trouble: "the model refused", cost_usd: 0.004 }, { status: 502 });
    const seen = await many(17, (i) => ask(key, `n${i}.com`));
    expect([times(seen, "try_again"), times(seen, "free_misses_used_up")]).toEqual([15, 2]);
  });
});

describe("a finder that is busy or was not asked", () => {
  it("costs nobody anything: no pool, no miss, no share, no bought searches", async () => {
    const { key } = await join();
    for (const [status, error] of [[503, "busy"], [404, "not_found"], [403, "forbidden"]] as const) {
      fakes.finder = () => Response.json({ error, message: "x", cost_usd: 0 }, { status });
      const seen = await many(20, (i) => ask(key, `n${i}.com`, i % 2 ? { headers: own } : {}));
      expect(times(seen, "try_again"), error).toBe(20);
    }
    expect([await pool(), await model(), await taken("miss"), await taken("ownmiss"), await taken("share")]).toEqual([0, 0, 0, 0, 0]);
    await env.DB.prepare("UPDATE accounts SET search_micro = 8500000").run();
    fakes.finder = () => Response.json({ error: "busy", cost_usd: 0 }, { status: 503 });
    const r = await ask(key, "p.com");
    expect(r.body.message).toContain("Very many people");
    expect(r.headers.get("retry-after")).toBe("10");
    expect(await purse()).toBe(8_500_000);
    expect(await left(key)).toBe(1);
  });
});

describe("the part of one account in the pool", () => {
  it("is 30 cents a day, about 100 names; then others still have theirs", async () => {
    const [a, b] = [await join(), await join()];
    fakes.finder = () => ({ ...ANN, cost_usd: 0.013 });
    const seen = await many(50, (i) => ask(a.key, `n${i}.com`));
    expect([times(seen, "found"), times(seen, "free_share_used_up")]).toEqual([22, 28]);
    expect(await pool()).toBe(22 * 13_000);
    expect(await taken("miss")).toBe(0);
    const r = await ask(a.key, "z.com");
    expect(r).toMatchObject({ status: 429, body: { error: "free_share_used_up", refills_at: expect.stringMatching(/T00:00:00\.000Z$/) } });
    expect(r.body.message).toMatch(/about 100 names a day.*00:00 UTC.*X-Search-Key.*right now/);
    expect(r.body.message).not.toContain("bought credit");
    expect((await ask(a.key, "z.com", { env: SHOP })).body.message).toContain("bought credit");
    // Others, kept answers, an own search key and bought searches go on.
    expect((await ask(b.key, "z.com")).body.found).toBe(true);
    expect((await ask(a.key, "z.com")).body).toMatchObject({ found: true, cached: true });
    expect((await ask(a.key, "y.com", { headers: own })).body.found).toBe(true);
    await env.DB.prepare("UPDATE accounts SET search_micro = 100000").run();
    expect((await ask(a.key, "x.com")).body.found).toBe(true);
    vi.setSystemTime(Date.now() + 86_400_000);
    await env.DB.prepare("UPDATE accounts SET search_micro = 0").run();
    expect((await ask(a.key, "w.com")).body.found).toBe(true);
    await booksAreRight();
  });

  it("cannot be passed by parallel questions", async () => {
    const { key } = await join();
    fakes.finder = async () => (await pause(20), { ...ANN, cost_usd: 0.02 });
    for (let round = 0; round < 3; round++) await Promise.all([1, 2, 3].map((k) => ask(key, `r${round}k${k}.com`, { env: { ACCOUNT_POOL_USD_PER_DAY: "0.10" } })));
    expect(fakes.asked).toHaveLength(5);
    expect(await pool()).toBe(100_000);
  });
});

describe("the vars", () => {
  it("stop the API when one is missing or wrong, and name only the search services we want", async () => {
    const { key } = await join();
    for (const name of ["ACCOUNT_POOL_USD_PER_DAY", "MODEL_USD_PER_DAY", "OWN_KEY_MISSES_PER_DAY"] as const) {
      for (const odd of [undefined, "", "a lot"]) expect((await ask(key, "a.com", { headers: own, env: { POOL_USD_PER_DAY: "0", [name]: odd } as never })).status === 500 || name === "ACCOUNT_POOL_USD_PER_DAY", name).toBe(true);
    }
    expect((await ask(key, "a.com", { env: { ACCOUNT_POOL_USD_PER_DAY: "" } })).status).toBe(500);
    expect(fakes.asked.filter((a) => !a.search)).toHaveLength(0);
    expect(env.SEARCH_PROVIDERS).toBe("exa,keenable,linkup,tavily");
    expect(await count("SELECT COUNT(*) AS n FROM ledger WHERE state = 'reserved'")).toBe(0);
  });
});
