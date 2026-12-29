import { MINUTE, RULES, cents, usdToMicro, whole, type Env } from "./env";
import { ApiError, slowDown } from "./http";
import { shopIsOpen } from "./shop";

/**
 * Takes the price away before the question is asked, and says how much it took: `price`, or what is
 * left when that is less but at least `least`. Both statements run in one transaction, and the
 * first one only writes a line when the credit is there and fewer than 3 questions are running.
 * So parallel calls can never go below zero.
 */
export async function reserve(env: Env, accountId: string, id: string, price: number, least: number): Promise<number> {
  const [line] = await env.DB.batch<{ delta_micro: number }>([
    env.DB.prepare(
      `INSERT INTO ledger (id, account_id, kind, state, delta_micro, created_at)
       SELECT ?1, a.id, 'question', 'reserved', -MIN(a.balance_micro, ?3), ?4 FROM accounts a
       WHERE a.id = ?2 AND a.balance_micro >= ?6
         AND (SELECT COUNT(*) FROM ledger WHERE account_id = ?2 AND state = 'reserved') < ?5
       RETURNING delta_micro`,
    ).bind(id, accountId, price, Date.now(), RULES.asksAtOnce, least),
    env.DB.prepare(
      `UPDATE accounts SET balance_micro = balance_micro + (SELECT delta_micro FROM ledger WHERE id = ?1)
       WHERE id = ?2 AND EXISTS (SELECT 1 FROM ledger WHERE id = ?1)`,
    ).bind(id, accountId),
  ]);
  const held = line!.results[0];
  if (held) return Math.abs(held.delta_micro);
  const { left, waiting } = (await env.DB.prepare("SELECT balance_micro AS left, (SELECT COALESCE(-SUM(delta_micro), 0) FROM ledger WHERE account_id = ?1 AND state = 'reserved') AS waiting FROM accounts WHERE id = ?1").bind(accountId).first<{ left: number; waiting: number }>()) ?? { left: 0, waiting: 0 };
  // Not used up, only held: a question for buyers holds the price of ten companies until it knows how many there are.
  if (left < least && left + waiting >= least) throw slowDown("Another question of yours is still running and holds what is left of your credit. What it does not need is yours again when it ends. Please wait a few seconds.", 10);
  if (left < least) {
    const own = whole(env.OWN_KEY_PRICE_MICRO, "OWN_KEY_PRICE_MICRO");
    throw new ApiError(
      402,
      "credit_used_up",
      `Your credit is used up. ${shopIsOpen(env) ? "Buy more on your account page, at /app#buy." : "There is nothing to buy yet."}${left >= own && left > 0 ? ` What is left is enough for an answer with your own search key (X-Search-Provider and X-Search-Key), which costs ${cents(own)}.` : ""}`,
      { credit_left_usd: left / 1e6 },
    );
  }
  throw slowDown(`At most ${RULES.asksAtOnce} questions at once for each account.`, 2);
}

/** Turns the reservation into the real price, once. Zero takes the line away again. Returns the credit left. */
export async function settle(env: Env, accountId: string, id: string, micro: number, log: { kind: string; website: string; found: boolean } | null): Promise<number> {
  const held = "(SELECT delta_micro FROM ledger WHERE id = ?1 AND state = 'reserved')";
  const sql = [
    env.DB.prepare(`UPDATE accounts SET balance_micro = balance_micro - ${held} - ?3 WHERE id = ?2 AND ${held} IS NOT NULL`).bind(id, accountId, micro),
    micro > 0
      ? env.DB.prepare("UPDATE ledger SET state = 'settled', delta_micro = -?2 WHERE id = ?1 AND state = 'reserved'").bind(id, micro)
      : env.DB.prepare("DELETE FROM ledger WHERE id = ?1 AND state = 'reserved'").bind(id),
  ];
  if (log) {
    sql.push(
      env.DB.prepare(
        `INSERT INTO questions (id, account_id, kind, website, found, charge_micro, created_at)
         SELECT ?1, id, ?3, ?4, ?5, ?6, ?7 FROM accounts WHERE id = ?2`,
      ).bind(id, accountId, log.kind, log.website, log.found ? 1 : 0, micro, Date.now()),
    );
  }
  sql.push(env.DB.prepare("SELECT balance_micro FROM accounts WHERE id = ?1").bind(accountId));
  const left = (await env.DB.batch<{ balance_micro: number }>(sql)).at(-1)!.results[0];
  return left?.balance_micro ?? 0;
}

/** For the cron: a question that never came to an end gives its money back. */
export async function releaseStuck(env: Env): Promise<void> {
  const before = Date.now() - RULES.reserveMinutes * MINUTE;
  const stuck = "FROM ledger WHERE state = 'reserved' AND created_at < ?1";
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE accounts SET balance_micro = balance_micro - (SELECT SUM(delta_micro) ${stuck} AND account_id = accounts.id)
       WHERE id IN (SELECT account_id ${stuck})`,
    ).bind(before),
    env.DB.prepare(`DELETE ${stuck}`).bind(before),
  ]);
}

// ── The two daily pots (UTC): what free web searches may cost, and what our model may cost beside them ──

const POTS = {
  /** The pool: free questions with a web search of ours. Searches and model. */
  searches: { column: "used_micro", most: "POOL_USD_PER_DAY" },
  /** Only the model: questions with an own search key, or asked while the pool is empty. */
  model: { column: "model_micro", most: "MODEL_USD_PER_DAY" },
} as const;
export type Pot = keyof typeof POTS;

export const today = (): string => new Date().toISOString().slice(0, 10);

/** Takes the worst case out of today's pot. Returns the day to settle, or null when it is empty. */
export async function takeFromPot(env: Env, pot: Pot, worstMicro: number): Promise<string | null> {
  const { sql, read } = takeFromPotSql(env, pot, worstMicro);
  return read(await sql.all());
}

/** The statement of `takeFromPot`, for a batch, and what makes the day of its result. */
export function takeFromPotSql(env: Env, pot: Pot, worstMicro: number): { sql: D1PreparedStatement; read: (r: D1Result<any>) => string | null } {
  const { column, most } = POTS[pot];
  const day = today();
  return {
    sql: env.DB.prepare(
      `INSERT INTO pool (day, used_micro, model_micro) SELECT ?1, ?3, ?4 WHERE ?2 <= ?5
       ON CONFLICT (day) DO UPDATE SET ${column} = ${column} + ?2 WHERE ${column} + ?2 <= ?5 RETURNING day`,
    ).bind(day, worstMicro, pot === "searches" ? worstMicro : 0, pot === "model" ? worstMicro : 0, usdToMicro(env[most], most)),
    read: ({ results }) => (results.length ? day : null),
  };
}

/** Puts back what was not needed. Not called when the cost is unknown: then the worst case stands. */
export function settlePotSql(env: Env, pot: Pot, day: string, worstMicro: number, costMicro: number): D1PreparedStatement {
  const { column } = POTS[pot];
  return env.DB.prepare(`UPDATE pool SET ${column} = MAX(0, ${column} - ?2 + ?3) WHERE day = ?1`).bind(day, worstMicro, costMicro);
}

// ── The purse: what bought credit pays for ─────────────────────────────────────────────

/** Takes the worst case out of what this account's purchases may still cost. False: nothing bought, or used up. */
export async function takeFromPurse(env: Env, accountId: string, worstMicro: number): Promise<boolean> {
  const { meta } = await env.DB.prepare("UPDATE accounts SET search_micro = search_micro - ?2 WHERE id = ?1 AND search_micro >= ?2").bind(accountId, worstMicro).run();
  return meta.changes > 0;
}

export async function settlePurse(env: Env, accountId: string, worstMicro: number, costMicro: number): Promise<void> {
  await env.DB.prepare("UPDATE accounts SET search_micro = MAX(0, search_micro + ?2 - ?3) WHERE id = ?1").bind(accountId, worstMicro, costMicro).run();
}
