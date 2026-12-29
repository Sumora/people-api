import { describe, expect, it } from "vitest";
import type { Env } from "../src/env";
import { NOBODY, ask, askFor, bearer, booksAreRight, call, count, env, fakes, join, web } from "./help";

/**
 * The database is in one place, and most callers are far from it: each time a question waits for it costs a
 * whole journey. Statements that are sent at the same time, or in one batch, wait only once.
 */
function far(breaks?: RegExp) {
  const seen = { waits: 0 };
  const real = new WeakMap<object, { s: D1PreparedStatement; sql: string }>();
  let open = 0;
  const trip = async <T>(sql: string[], go: () => Promise<T>): Promise<T> => {
    if (open++ === 0) seen.waits++;
    try {
      if (breaks && sql.some((s) => breaks.test(s))) throw new Error("the database is away");
      return await go();
    } finally {
      open--;
    }
  };
  const wrap = (s: D1PreparedStatement, sql: string): D1PreparedStatement => {
    const w = {
      bind: (...v: unknown[]) => wrap(s.bind(...v), sql),
      first: (column?: string) => trip([sql], () => (column === undefined ? s.first() : s.first(column))),
      all: () => trip([sql], () => s.all()),
      run: () => trip([sql], () => s.run()),
    } as unknown as D1PreparedStatement;
    real.set(w, { s, sql });
    return w;
  };
  const DB = {
    prepare: (sql: string) => wrap(env.DB.prepare(sql), sql),
    batch: (all: D1PreparedStatement[]) => trip(all.map((w) => real.get(w)!.sql), () => env.DB.batch(all.map((w) => real.get(w)!.s))),
  } as unknown as D1Database;
  return { env: { DB } as Partial<Env>, seen };
}

describe("a question", () => {
  it("does not wait for the database again and again", async () => {
    const { key } = await join();
    const waits = async (go: (e: Partial<Env>) => Promise<{ status: number }>) => {
      const f = far();
      expect((await go(f.env)).status).toBe(200);
      return f.seen.waits;
    };
    for (const kind of ["who", "company", "signals"] as const) {
      expect(await waits((e) => askFor(kind, key, "acme.com", { env: e })), `${kind}, new`).toBeLessThanOrEqual(6);
      expect(await waits((e) => askFor(kind, key, "acme.com", { env: e })), `${kind}, kept`).toBeLessThanOrEqual(3);
    }
    const tool = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "find_person", arguments: { website: "acme.com" } } };
    expect(await waits((e) => call("POST", "/mcp", { body: tool, headers: bearer(key), env: e }))).toBeLessThanOrEqual(3);
    expect(await waits((e) => call("POST", "/try", { body: { ask: "who", website: "b.com" }, headers: web, env: e }))).toBeLessThanOrEqual(5);
    expect(await waits((e) => call("POST", "/try", { body: { ask: "who", website: "b.com" }, headers: web, env: e }))).toBeLessThanOrEqual(2);
    fakes.finder = () => NOBODY;
    expect(await waits((e) => ask(key, "c.com", { env: e }))).toBeLessThanOrEqual(6);
    await booksAreRight();
  });

  it("gives the price back when the look for a copy fails, or no copy can be kept", async () => {
    const { key } = await join();
    for (const breaks of [/SELECT body FROM answers/, /INSERT INTO answers/]) {
      expect((await ask(key, "acme.com", { env: far(breaks).env })).status).toBe(500);
      expect(await count("SELECT COUNT(*) AS n FROM ledger WHERE state = 'reserved'")).toBe(0);
      expect(await count("SELECT balance_micro AS n FROM accounts")).toBe(1_000_000);
      expect(await count("SELECT COALESCE(SUM(used_micro), 0) AS n FROM pool"), "only what it really cost").toBeLessThanOrEqual(5_000);
    }
    await booksAreRight();
  });

  it("counts nothing for a key that does not exist, and at most 30 at the same moment for one that does", async () => {
    const { key } = await join();
    const asks = async () => count("SELECT COALESCE(SUM(n), 0) AS n FROM counters WHERE bucket LIKE 'ask:%'");
    expect((await ask(`ppl_live_${"x".repeat(40)}`)).status).toBe(401);
    expect(await asks()).toBe(0);
    const all = await Promise.all(Array.from({ length: 34 }, () => call("GET", "/v1/who?website=nothing", { headers: bearer(key) })));
    expect(all.filter((r) => r.body.error === "slow_down")).toHaveLength(4);
    expect(await asks()).toBe(30);
  });

  it("that finds one pot full takes nothing out of the others", async () => {
    const { key } = await join();
    const left = async () => [await count("SELECT COALESCE(SUM(used_micro), 0) AS n FROM pool"), await count("SELECT COALESCE(SUM(n), 0) AS n FROM counters WHERE bucket LIKE 'miss:%' OR bucket LIKE 'share:%'")];
    for (const [full, status] of [[{ POOL_USD_PER_DAY: "0.000001", MODEL_USD_PER_DAY: "0" }, 503], [{ ACCOUNT_POOL_USD_PER_DAY: "0" }, 429], [{ FREE_MISSES_PER_DAY: "0" }, 429]] as const) {
      const all = await Promise.all([1, 2, 3].map((n) => ask(key, `full${n}.com`, { env: full })));
      expect(all.map((r) => r.status), JSON.stringify(full)).toEqual([status, status, status]);
      expect(await left(), JSON.stringify(full)).toEqual([0, 0]);
    }
    await booksAreRight();
  });
});
