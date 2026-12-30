import { DAY, MINUTE, RULES, providers, usd, usdToMicro, whole, type Ctx, type Env } from "./env";
import { sha256 } from "./crypto";
import { askFinder, type Bill } from "./finder";
import { ApiError, bad } from "./http";
import { KINDS, priceOf, type AnyKind, type Fields, type KindName } from "./kinds";
import { blocksFor, blocksSql, type Blocks } from "./leftout";
import { giveBack, giveBackSql, take, takeSql } from "./limits";
import { reserve, settle, settlePotSql, settlePurse, takeFromPot, takeFromPotSql, takeFromPurse } from "./money";
import { shopIsOpen } from "./shop";
import type { Raw } from "./tidy";
import { websiteOf } from "./website";
import { freeNames } from "./words";

/** The one way every question goes: price, copy, search money, finder, people left out, price kept or given back. */
export interface Question {
  kind: AnyKind;
  website: string;
  fields: Fields;
  fresh: boolean;
  search: { provider: string; key: string } | null;
}

/** What every answer has, whatever was asked. The names of these fields are a promise: see /openapi.json. */
export interface Answer extends Raw {
  found: boolean;
  why: string | null;
  website: string;
  charged_usd: number;
  credit_left_usd: number;
  cached: boolean;
  request_id: string;
  seconds: number;
}

/** An answer before it is put into words. This is also what is kept for a repeated Idempotency-Key. */
interface Done {
  said: unknown;
  chargeMicro: number;
  leftMicro: number;
  cached: boolean;
  id: string;
  seconds: number;
}

export function questionOf(env: Env, name: KindName, input: Raw, headers: Headers): Question {
  const kind = KINDS[name];
  const fresh = input.fresh;
  if (![undefined, null, "", "0", "1", "true", "false", 0, 1, true, false].includes(fresh as never)) throw bad('"fresh" has to be 1 or 0.');
  return {
    kind,
    website: websiteOf(input.website),
    fields: kind.fields(input),
    fresh: fresh === "1" || fresh === "true" || fresh === 1 || fresh === true,
    search: searchOf(env, headers),
  };
}

function searchOf(env: Env, headers: Headers): Question["search"] {
  const provider = headers.get("x-search-provider")?.trim().toLowerCase();
  const key = headers.get("x-search-key")?.trim();
  if (!provider && !key) return null;
  if (!provider || !key) throw bad("Send both X-Search-Provider and X-Search-Key, or neither.");
  // A fixed list, because one kind of search takes an address for a key. A stranger must not choose what the finder opens.
  if (!providers(env).includes(provider)) throw bad(`X-Search-Provider has to be one of: ${providers(env).join(", ")}.`);
  if (key.length > 500) throw bad("X-Search-Key is too long.");
  return { provider, key };
}

/**
 * Asks, with or without an Idempotency-Key. Runs to its end even when the caller hangs up, so that
 * money, pool and copies stay in order.
 */
export async function ask(c: Ctx, accountId: string, q: Question, onceKey?: string): Promise<Answer> {
  const job = onceKey ? doOnce(c, accountId, q, onceKey) : run(c, accountId, q);
  c.exec.waitUntil(job.then(() => {}, () => {}));
  return inWords(q, await job);
}

const inWords = (q: Question, d: Done): Answer => ({
  found: q.kind.found(d.said),
  ...q.kind.say(d.said, q.fields),
  why: q.kind.why(d.said),
  website: q.website,
  charged_usd: usd(d.chargeMicro),
  credit_left_usd: usd(d.leftMicro),
  cached: d.cached,
  request_id: d.id,
  seconds: d.seconds,
});

/** Asks for somebody without an account. Nothing is charged, so nothing is said about money. */
export async function askAsGuest(c: Ctx, q: Question): Promise<Omit<Answer, "charged_usd" | "credit_left_usd">> {
  const start = Date.now();
  const job = answerFor(c, GUEST, q);
  c.exec.waitUntil(job.then(() => {}, () => {}));
  const got = await job;
  const { charged_usd: _, credit_left_usd: __, ...answer } = inWords(q, { ...got, chargeMicro: 0, leftMicro: 0, id: c.id, seconds: Math.round((Date.now() - start) / 100) / 10 });
  return answer;
}

/** One question: take the price, look for an answer, keep the price only if something was found. */
async function run(c: Ctx, accountId: string, q: Question): Promise<Done> {
  const { env } = c;
  const start = Date.now();
  const price = priceOf(env, q.kind);
  const low = q.search ? whole(env.OWN_KEY_PRICE_MICRO, "OWN_KEY_PRICE_MICRO") : price;
  // Looked up while the price is taken, so that the caller waits for one journey to the database and not for two.
  const early = lookUp(env, accountId, q);
  early.catch(() => {}); // when no price can be taken, nobody asks what it found
  // Where each thing in an answer has its price, enough for the most of them is held, or what is left, if that is enough for one.
  const held = await reserve(env, accountId, c.id, price * (q.kind.most ?? 1), Math.min(price, low));

  let charge = 0;
  let log: Parameters<typeof settle>[4] = null;
  let got: Got;
  let left = 0;
  try {
    got = await answerFor(c, accountId, q, early);
    const found = q.kind.found(got.said);
    // The low price is for searches that the caller paid. A key that was never used, or is none, makes nothing cheaper.
    charge = found ? Math.min(held, (got.searches > 0 ? low : price) * (q.kind.count?.(got.said) ?? 1)) : 0;
    log = { kind: q.kind.name, website: q.website, found };
  } finally {
    left = await settle(env, accountId, c.id, charge, log);
  }
  return { said: got.said, chargeMicro: charge, leftMicro: left, cached: got.cached, id: c.id, seconds: Math.round((Date.now() - start) / 100) / 10 };
}

interface Got {
  said: unknown;
  cached: boolean;
  searches: number;
}

async function answerFor(c: Ctx, accountId: string, q: Question, early = lookUp(c.env, accountId, q)): Promise<Got> {
  const { env } = c;
  const { kept, blocks, purse } = await early;
  if (kept) return { said: await withoutLeftOut(env, q, kept, blocks), cached: true, searches: 0 };

  const payer = await whoPays(env, accountId, q, purse);
  const asking: NonNullable<AnyKind["ask"]> = q.kind.ask ?? askFinder;
  const result = await asking(env, q.kind, { website: q.website, ...q.fields, ...(q.search && { search: q.search }), pool: payer.searches, ...(payer.bought && !q.search && { paid: true }), ...(q.fresh && { fresh: true }) }, q.fresh);
  // Looked up after the finder: somebody may have asked to be left out while it was reading.
  const said = result.kind === "answer" ? await withoutLeftOut(env, q, result.answer) : null;
  const found = said !== null && q.kind.found(said);
  const complete = payer.searches || found;
  // Side by side, and both to their end: the money is put right also when no copy can be kept.
  const written = await Promise.allSettled([payer.settle(result.bill, found), said !== null && !q.search && complete && keepCopy(env, q, said)]);
  for (const w of written) if (w.status === "rejected") throw w.reason;

  if (result.kind === "refused") {
    if (result.error === "not_a_website") throw new ApiError(400, "not_a_website", "That is not a website we can read. Nothing was charged.");
    if (result.error === "search_key_refused" && q.search) {
      throw new ApiError(400, "search_key_refused", `${q.search.provider} does not accept your search key, or it has no credit there. Check X-Search-Provider and X-Search-Key. Nothing was charged.`);
    }
    throw bad("The finder did not accept this question. If you sent your own search key, check its name and value. Nothing was charged.");
  }
  if (result.kind === "trouble") {
    if (result.busy) throw new ApiError(503, "try_again", "Very many people are asking right now. Nothing was charged. Please try again in a few seconds.", {}, { "retry-after": "10" });
    throw new ApiError(503, "try_again", "The finder had trouble with this one. Nothing was charged. Please try again in a minute.", {}, { "retry-after": "60" });
  }

  if (!q.search && !complete && q.kind.why(said) !== "left_out") {
    const buyer = await env.DB.prepare("SELECT 1 FROM purchases WHERE account_id = ?1 AND state = 'paid' LIMIT 1").bind(accountId).first();
    if (buyer) console.error("an account that bought credit has used up its searches: is PAID_SEARCH_SHARE too low?");
    throw poolEmpty(env, true);
  }
  return { said, cached: false, searches: result.bill.searches };
}

/** All who ask without an account are one: they share a part of the pool, and the model alone does not read for them. */
const GUEST = "guest";

// ── Who pays for our web search and our model ────────────────────────────────────────────────────

interface Payer {
  /** May the finder search on our account? */
  searches: boolean;
  /** Bought credit pays, so the finder's spare search may take over when the first is out of money. */
  bought?: boolean;
  /** Puts back what was not needed. An unknown cost stays booked as the worst case. */
  settle(bill: Bill, found: boolean): Promise<void>;
}

/** Asked, not free for us, and nobody pays for it: such a question counts as one that found nothing. */
const isMiss = (cost: number | null, found: boolean): boolean => cost !== 0 && !found;

/** This account's purchases, or the pool that all share, or the pot for our model alone. Never nobody. */
async function whoPays(env: Env, accountId: string, q: Question, purse: number): Promise<Payer> {
  if (accountId === GUEST) {
    const guests = await fromPool(env, GUEST, q.kind.worstMicro, usdToMicro(env.TRY_USD_PER_DAY, "TRY_USD_PER_DAY"), Number.MAX_SAFE_INTEGER);
    if (!guests) throw poolEmpty(env, false);
    return guests;
  }
  // With a search key of their own only our model is left to pay.
  const worst = q.search ? modelWorst(q.kind) : q.kind.worstMicro;
  if (purse >= worst && (await takeFromPurse(env, accountId, worst))) {
    return {
      searches: !q.search,
      bought: true,
      async settle(bill) {
        const cost = q.search ? bill.model : bill.cost;
        if (cost !== null) await settlePurse(env, accountId, worst, cost);
      },
    };
  }
  return (q.search ? null : await fromPool(env, accountId, worst)) ?? fromModelPot(env, accountId, modelWorst(q.kind), q.search !== null);
}

const modelWorst = (kind: AnyKind): number => kind.modelWorstMicro ?? RULES.modelWorstMicro;

/**
 * Nothing found is free, so one account may find nothing only so many times a day at the cost of
 * all, and may take only a part of the pool. Both are taken before the question and given back
 * after, so parallel calls cannot slip through. Null when the pool is empty.
 */
async function fromPool(
  env: Env,
  accountId: string,
  worst: number,
  mostMicro = usdToMicro(env.ACCOUNT_POOL_USD_PER_DAY, "ACCOUNT_POOL_USD_PER_DAY"),
  most = whole(env.FREE_MISSES_PER_DAY, "FREE_MISSES_PER_DAY"),
): Promise<Payer | null> {
  // All three at once, in one journey to the database. What was taken beside one that is full goes back.
  const wants = [takeSql(env, `miss:${accountId}`, DAY, most), takeSql(env, `share:${accountId}`, DAY, mostMicro, worst)] as const;
  const pot = takeFromPotSql(env, "searches", worst);
  const [a, b, d] = await env.DB.batch([wants[0].sql, wants[1].sql, pot.sql]);
  const [place, share, day] = [wants[0].read(a!), wants[1].read(b!), pot.read(d!)];
  if (!place.ok || !share.ok || !day) {
    const back = [place.ok && giveBackSql(env, place), share.ok && giveBackSql(env, share, worst), day && settlePotSql(env, "searches", day, worst, 0)].filter((s) => !!s);
    if (back.length) await env.DB.batch(back);
    if (!place.ok) throw missesUsedUp(env, most, true);
    if (!share.ok) throw shareUsedUp(env);
    return null;
  }
  return {
    searches: true,
    async settle({ cost }, found) {
      const sql = cost !== null ? [settlePotSql(env, "searches", day, worst, cost), giveBackSql(env, share, worst - cost)] : [];
      if (!isMiss(cost, found)) sql.push(giveBackSql(env, place));
      if (sql.length) await env.DB.batch(sql);
    },
  };
}

/** No search on our account: an own key, or an empty pool. The model still costs us something, so this has an end as well. */
async function fromModelPot(env: Env, accountId: string, worst: number, ownKey: boolean): Promise<Payer> {
  const most = whole(env.OWN_KEY_MISSES_PER_DAY, "OWN_KEY_MISSES_PER_DAY");
  const place = await take(env, `ownmiss:${accountId}`, DAY, most);
  if (!place.ok) throw missesUsedUp(env, most, false);
  const day = await takeFromPot(env, "model", worst);
  if (!day) {
    await giveBack(env, place);
    throw ownKey ? modelPotEmpty(env) : poolEmpty(env, false);
  }
  return {
    searches: false,
    async settle({ model }, found) {
      if (model !== null) await settlePotSql(env, "model", day, worst, model).run();
      if (!isMiss(model, found)) await giveBack(env, place);
    },
  };
}

function tomorrow(): { more: { refills_at: string }; headers: { "retry-after": string } } {
  const at = Math.ceil((Date.now() + 1) / DAY) * DAY;
  return { more: { refills_at: new Date(at).toISOString() }, headers: { "retry-after": String(Math.ceil((at - Date.now()) / 1000)) } };
}
/** What still works today. An own search key needs our model too, so it is not always a way out. */
function orElse(env: Env, ownKeyWorks: boolean): string {
  const ways = [shopIsOpen(env) && "bought credit (/app#buy)", ownKeyWorks && "your own search key (X-Search-Provider and X-Search-Key)"].filter(Boolean);
  return `${ways.length ? `With ${ways.join(" or ")} it works right now. ` : ""}Nothing was charged.`;
}

function poolEmpty(env: Env, ownKeyWorks: boolean): ApiError {
  const { more, headers } = tomorrow();
  return new ApiError(503, "free_pool_empty", `The free web searches for today are used up, and this company's own website does not answer the question. They fill up again at 00:00 UTC. ${orElse(env, ownKeyWorks)}`, more, headers);
}

function modelPotEmpty(env: Env): ApiError {
  const { more, headers } = tomorrow();
  return new ApiError(503, "free_pool_empty", `Your own key pays for the search, but our language model reads the pages, and what that may cost us in a day is used up. It starts again at 00:00 UTC. ${orElse(env, false)}`, more, headers);
}

function shareUsedUp(env: Env): ApiError {
  const { more, headers } = tomorrow();
  return new ApiError(429, "free_share_used_up", `You have used your part of today's free web searches. All accounts share them, so each gets enough for about ${freeNames(env)} names a day. Your next part is there at 00:00 UTC. ${orElse(env, true)}`, more, headers);
}

function missesUsedUp(env: Env, most: number, ownKeyWorks: boolean): ApiError {
  const { more, headers } = tomorrow();
  const why = ownKeyWorks ? "because all accounts share the free web searches" : "because our language model reads the pages each time, also with your own search key";
  return new ApiError(429, "free_misses_used_up", `Questions that find nothing are free, but only ${most} times a day for each account, ${why}. It starts again at 00:00 UTC. ${orElse(env, ownKeyWorks)}`, more, headers);
}

// ── Kept copies ──────────────────────────────────────────────────────────────────────────────────

async function withoutLeftOut(env: Env, q: Question, said: unknown, known?: Blocks): Promise<unknown> {
  const sites = [...new Set([q.website, ...(q.kind.speaksOf?.(said) ?? [])])];
  const all = await Promise.all(sites.map((website) => (known?.website === website ? known : blocksFor(env, website))));
  for (const blocks of all) if (blocks.hashes.size) said = await q.kind.withoutLeftOut(blocks, said);
  return said;
}

/** What else was asked, so that "Acme" and "ACME" share a copy, and 7 days and 30 days do not. */
const about = (q: Question): string => JSON.stringify(Object.entries(q.fields)).normalize("NFKC").toLowerCase();

interface Early {
  /** An answer that is still fresh, or null. */
  kept: unknown;
  /** Who is left out at this website, seen at the same moment as the copy. */
  blocks?: Blocks;
  /** What this account's purchases may still cost. Only `takeFromPurse` takes from it; this saves asking an empty one. */
  purse: number;
}

/** Everything that can be read before anything is decided, in one journey to the database. */
async function lookUp(env: Env, accountId: string, q: Question): Promise<Early> {
  const sql = [env.DB.prepare("SELECT search_micro FROM accounts WHERE id = ?1").bind(accountId)];
  // A caller with an own search key pays less, so they get no copy that somebody else paid for.
  const left = !q.search && !q.fresh ? await blocksSql(env, q.website) : null;
  if (left) {
    sql.push(
      env.DB.prepare("SELECT body FROM answers WHERE website = ?1 AND kind = ?2 AND about = ?3 AND expires_at > ?4").bind(q.website, q.kind.name, about(q), Date.now()),
      left.sql,
    );
  }
  const [account, copy, names] = await env.DB.batch<Record<string, unknown>>(sql);
  const body = copy?.results[0]?.body as string | undefined;
  return { kept: body ? JSON.parse(body) : null, blocks: left?.read(names!.results), purse: (account!.results[0]?.search_micro as number | undefined) ?? 0 };
}

async function keepCopy(env: Env, q: Question, said: unknown): Promise<void> {
  const long = q.kind.found(said) || q.kind.why(said) === "left_out";
  const { keepFound, keepNothing } = q.kind;
  await env.DB.prepare(
    `INSERT INTO answers (website, kind, about, body, expires_at) VALUES (?1, ?2, ?3, ?4, ?5)
     ON CONFLICT (website, kind, about) DO UPDATE SET body = excluded.body, expires_at = excluded.expires_at`,
  )
    .bind(q.website, q.kind.name, about(q), JSON.stringify(said), Date.now() + (long ? keepFound : typeof keepNothing === "function" ? keepNothing(said) : keepNothing))
    .run();
}

// ── Idempotency-Key ──────────────────────────────────────────────────────────────────────────────

/** The same key gives the same answer for 24 hours and is charged once. Errors are not kept. */
async function doOnce(c: Ctx, accountId: string, q: Question, key: string): Promise<Done> {
  if (key.length > 200) throw bad("Idempotency-Key may have at most 200 characters.");
  const { DB } = c.env;
  const hash = await sha256(key);
  const bodyHash = await sha256(JSON.stringify([q.kind.name, q.website, q.fields, q.fresh, q.search?.provider ?? null]));
  const now = Date.now();
  // Takes the line if it is new, older than 24 hours, or left behind by a question that never ended.
  const mine = await DB.prepare(
    `INSERT INTO idempotency (account_id, hash, body_hash, owner, response, created_at) VALUES (?1, ?2, ?3, ?4, NULL, ?5)
     ON CONFLICT (account_id, hash) DO UPDATE SET body_hash = excluded.body_hash, owner = excluded.owner, response = NULL, created_at = excluded.created_at
     WHERE created_at < ?6 OR (response IS NULL AND created_at < ?7)`,
  )
    .bind(accountId, hash, bodyHash, c.id, now, now - DAY, now - RULES.reserveMinutes * MINUTE)
    .run();

  if (mine.meta.changes === 0) {
    const old = await DB.prepare("SELECT body_hash, response FROM idempotency WHERE account_id = ?1 AND hash = ?2").bind(accountId, hash).first<{ body_hash: string; response: string | null }>();
    if (old && old.body_hash !== bodyHash) throw new ApiError(422, "other_question", "This Idempotency-Key was already used for another question.");
    if (!old?.response) throw new ApiError(409, "still_running", "The first question with this Idempotency-Key is still running.", {}, { "retry-after": "3" });
    c.headers.set("idempotent-replayed", "true");
    const done = JSON.parse(old.response) as Done;
    return { ...done, said: await withoutLeftOut(c.env, q, done.said) };
  }

  try {
    const done = await run(c, accountId, q);
    await DB.prepare("UPDATE idempotency SET response = ?4 WHERE account_id = ?1 AND hash = ?2 AND owner = ?3").bind(accountId, hash, c.id, JSON.stringify(done)).run();
    return done;
  } catch (e) {
    await DB.prepare("DELETE FROM idempotency WHERE account_id = ?1 AND hash = ?2 AND owner = ?3").bind(accountId, hash, c.id).run();
    throw e;
  }
}
