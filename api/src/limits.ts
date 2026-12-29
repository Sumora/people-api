import { DAY, MINUTE, RULES, secret, type Ctx, type Env } from "./env";
import { salted } from "./crypto";
import { network, slowDown } from "./http";

export interface Taken {
  ok: boolean;
  n: number;
  /** Seconds until counting starts again. */
  resetIn: number;
  bucket: string;
  period: number;
}

/** Counts up by one (or by an amount of money), unless that goes over the limit. One statement, so parallel calls cannot slip through. */
export async function take(env: Env, bucket: string, windowMs: number, limit: number, amount = 1): Promise<Taken> {
  const { sql, read } = takeSql(env, bucket, windowMs, limit, amount);
  return read(await sql.all());
}

/** The statement of `take`, for a batch, and what makes `Taken` of its result. */
export function takeSql(env: Env, bucket: string, windowMs: number, limit: number, amount = 1): { sql: D1PreparedStatement; read: (r: D1Result<any>) => Taken } {
  const now = Date.now();
  const period = Math.floor(now / windowMs);
  const end = (period + 1) * windowMs;
  return {
    sql: env.DB.prepare(
      `INSERT INTO counters (bucket, period, n, expires_at) SELECT ?1, ?2, ?5, ?3 WHERE ?5 <= ?4
       ON CONFLICT (bucket, period) DO UPDATE SET n = n + ?5 WHERE n + ?5 <= ?4 RETURNING n`,
    ).bind(bucket, period, end, limit, amount),
    read: ({ results: [row] }) => ({ ok: row !== undefined, n: row?.n ?? limit, resetIn: Math.ceil((end - now) / 1000), bucket, period }),
  };
}

/** Counts down again, in the same period: it did not count after all, or cost less. Below zero it counts up: it cost more. */
export async function giveBack(env: Env, t: Taken, amount = 1): Promise<void> {
  await giveBackSql(env, t, amount).run();
}
export const giveBackSql = (env: Env, t: Taken, amount = 1): D1PreparedStatement =>
  env.DB.prepare("UPDATE counters SET n = MAX(0, n - ?3) WHERE bucket = ?1 AND period = ?2").bind(t.bucket, t.period, amount);

/** How far a counter stands, also when it did not count this time. */
export async function countOf(env: Env, t: Taken): Promise<number> {
  return (await env.DB.prepare("SELECT n FROM counters WHERE bucket = ?1 AND period = ?2").bind(t.bucket, t.period).first<number>("n")) ?? 0;
}

/** The bucket of a network address: a hash that changes its salt every day. */
export async function networkBucket(c: Ctx, use: string, wide = false): Promise<string> {
  const day = Math.floor(Date.now() / DAY);
  return `${use}:${await salted(secret(c.env, "HASH_SALT"), `network ${day}`, network(c.req, wide))}`;
}

/** Everything or nothing: what was taken before one that is full is given back. `full` says which one that was. */
export async function takeAll(env: Env, wants: { bucket: string; most: number }[], windowMs: number): Promise<{ taken: Taken[]; full: (Taken & { at: number }) | null }> {
  const taken: Taken[] = [];
  for (const [at, { bucket, most }] of wants.entries()) {
    const t = await take(env, bucket, windowMs, most);
    if (!t.ok) {
      for (const one of taken) await giveBack(env, one);
      return { taken: [], full: { ...t, at } };
    }
    taken.push(t);
  }
  return { taken, full: null };
}

/** The network a call comes from, and for IPv6 the wide one around it, which may do more. */
export async function networkWants(c: Ctx, use: string, most: number, mostWide: number): Promise<{ bucket: string; most: number }[]> {
  const wants = [{ bucket: await networkBucket(c, use), most }];
  if (network(c.req) !== network(c.req, true)) wants.push({ bucket: await networkBucket(c, use, true), most: mostWide });
  return wants;
}

/**
 * Looks up whose key or token this is. `asks`: it is for a question, so that is counted in the same
 * journey to the database. A key that does not exist finds no line, and so counts nothing.
 */
export async function whoIs(env: Env, sql: string, values: (string | number)[], asks: boolean): Promise<{ id: string; account_id: string; asked?: Taken } | null> {
  const find = env.DB.prepare(sql).bind(...values);
  if (!asks) return find.first();
  const n = values.length;
  const now = Date.now();
  const period = Math.floor(now / MINUTE);
  const end = (period + 1) * MINUTE;
  const [who, count] = await env.DB.batch<any>([
    find,
    env.DB.prepare(
      `INSERT INTO counters (bucket, period, n, expires_at) SELECT 'ask:' || w.id, ?${n + 1}, 1, ?${n + 2} FROM (${sql}) w WHERE true
       ON CONFLICT (bucket, period) DO UPDATE SET n = n + 1 WHERE n < ?${n + 3} RETURNING n`,
    ).bind(...values, period, end, RULES.asksPerMinute),
  ]);
  const row = who!.results[0];
  if (!row) return null;
  const line = count!.results[0];
  return { ...row, asked: { ok: line !== undefined, n: line?.n ?? RULES.asksPerMinute, resetIn: Math.ceil((end - now) / 1000), bucket: `ask:${row.id}`, period } };
}

/** 30 questions a minute for each key. Puts the RateLimit headers on the answer. */
export async function limitAsks(c: Ctx, by: { bucket: string; asked?: Taken }): Promise<void> {
  const t = by.asked ?? (await take(c.env, `ask:${by.bucket}`, MINUTE, RULES.asksPerMinute));
  c.headers.set("ratelimit-limit", String(RULES.asksPerMinute));
  c.headers.set("ratelimit-remaining", String(t.ok ? RULES.asksPerMinute - t.n : 0));
  c.headers.set("ratelimit-reset", String(t.resetIn));
  if (!t.ok) throw slowDown(`At most ${RULES.asksPerMinute} questions a minute for each key.`, t.resetIn);
}
