import { DAY, MINUTE, RULES, secret, usd, whole, type Ctx, type Env } from "./env";
import { randomCode, randomText, salted, sameHash, sha256 } from "./crypto";
import { addressOf, isThrowaway, ownDomain, sendMail } from "./email";
import { ApiError, bad, closed, cookieOf, fromOurPage, slowDown } from "./http";
import { KINDS, priceOf } from "./kinds";
import { countOf, giveBack, networkBucket, networkWants, take, takeAll, whoIs, type Taken } from "./limits";

const local = (c: Ctx) => c.url.hostname === "localhost" || c.url.hostname === "127.0.0.1";

// ── Sign-up ──────────────────────────────────────────────────────────────────────────────────────

const CODE_SENT = "If this address can get mail, a code is on its way. It works for 10 minutes.";
const ONLY_KNOWN = "So many people signed up today that we have no codes left for new accounts until 00:00 UTC. If this address has an account, a code to sign in is on its way. If not, please come back tomorrow.";
const SWITCHED_OFF = "The API is switched off right now, so there are no new accounts. If this address has one, a code to sign in is on its way.";

/**
 * Sends a code and gives the sentence to say. Behaves the same, word for word, whether the address
 * has an account or not, also when only people with an account get one.
 */
export async function signup(c: Ctx, input: Record<string, unknown>): Promise<string> {
  const { env } = c;
  const a = addressOf(input.email);
  if (isThrowaway(a.norm)) throw bad("Throw-away mail addresses do not work here. Please use a real one.");
  if (!env.RESEND_API_KEY && !local(c)) throw new Error("RESEND_API_KEY is missing");

  const salt = secret(env, "HASH_SALT");
  const net = await takeAll(env, await networkWants(c, "code", RULES.codesPerNetworkAndDay, RULES.codesPerWideNetwork), DAY);
  if (net.full) throw slowDown("Too many codes were sent to your network today. Please try again tomorrow.", net.full.resetIn);
  const who = await salted(salt, "code", a.norm);
  const minute = await take(env, `code1:${who}`, MINUTE, 1);
  if (!minute.ok) throw slowDown("A code was just sent to this address. Please wait a minute.", minute.resetIn);
  // Counted for each network, so that a stranger cannot use up the codes of an address so easily.
  const here = [
    { bucket: `code5:${who}:${await networkBucket(c, "", true)}`, most: RULES.codesPerAddressAndNetwork },
    { bucket: `code15:${who}`, most: RULES.codesPerAddressAndDay },
  ];
  const day = await takeAll(env, here, DAY);
  if (day.full) throw slowDown("Too many codes were sent to this address today. Please try again tomorrow.", day.full.resetIn);

  // An account gets its code at the address it was made with. Otherwise somebody who owns
  // name+x@company.com could sign in as name@company.com.
  const known = await env.DB.prepare("SELECT email FROM accounts WHERE email_norm = ?1").bind(a.norm).first<{ email: string }>();
  const off = env.API_ON === "off";
  if (off && !known) return SWITCHED_OFF;

  // The last part of the day's mails is kept for people who have an account, so that a flood of
  // new addresses cannot lock them out.
  const most = whole(env.CODE_MAILS_PER_DAY, "CODE_MAILS_PER_DAY");
  const forAll = Math.ceil(most * RULES.codesForAll);
  const all = await take(env, "codes", DAY, known ? most : forAll);
  if (!all.ok) {
    const sent = known ? most : await countOf(env, all);
    if (sent >= most) throw slowDown("So many people signed up today that we cannot send more mails until 00:00 UTC. Please come back tomorrow.", all.resetIn);
    return ONLY_KNOWN;
  }

  const code = randomCode();
  const to = known?.email ?? a.mail;
  await env.DB.prepare("INSERT INTO codes (email_norm, hash, sent_to, net, tries, expires_at) VALUES (?1, ?2, ?3, ?4, 0, ?5) ON CONFLICT (email_norm, hash) DO UPDATE SET expires_at = excluded.expires_at")
    .bind(a.norm, await salted(salt, "code", `${a.norm} ${code}`), to, await networkBucket(c, "code"), Date.now() + RULES.codeMinutes * MINUTE)
    .run();

  if (!env.RESEND_API_KEY) console.log(`local work, no mail is sent. The code is ${code}`);
  else {
    c.exec.waitUntil(
      sendMail(env, {
        to,
        subject: `${code} is your code for Sumora Free API`,
        text: `Your code for Sumora Free API is ${code}\n\nIt works for ${RULES.codeMinutes} minutes. Type it only at ${c.url.origin}\n\nYou did not ask for it? Then do nothing, and nothing happens.\n`,
      }),
    );
  }
  return off ? SWITCHED_OFF : all.n > forAll ? ONLY_KNOWN : CODE_SENT;
}

export interface Verified {
  accountId: string;
  apiKey: string | null;
  creditMicro: number;
  isNew: boolean;
}

/**
 * Checks the code and hands out a new key. On our own page somebody who already has a key is only
 * signed in, so that signing in does not leave a trail of forgotten keys. Whoever connects an app
 * there ("key": false) needs none at all.
 */
export async function verify(c: Ctx, input: Record<string, unknown>): Promise<Verified> {
  const { env } = c;
  const a = addressOf(input.email);
  const code = typeof input.code === "string" ? input.code.replace(/[\s-]/g, "") : "";
  const wrong = bad("The code is wrong or too old. After 5 tries you need a new one.");
  if (!/^\d{6}$/.test(code)) throw wrong;

  const hash = await salted(secret(env, "HASH_SALT"), "code", `${a.norm} ${code}`);
  const row = await guess(c, a.norm, hash);
  if (!row) throw wrong;

  let account = await findAccount(env, a.norm);
  const isNew = !account;
  if (isNew && env.API_ON === "off") throw closed();
  // First a place for a new account, then the code: whoever finds no place keeps a good code.
  const places = account ? [] : await placesForNew(c, a.norm);
  // Whoever deletes the line has used the code. It works once, also for two calls at the same moment.
  const used = await env.DB.prepare("DELETE FROM codes WHERE email_norm = ?1 AND hash = ?2").bind(a.norm, hash).run();
  if (used.meta.changes === 0) {
    for (const p of places) await giveBack(env, p);
    throw wrong;
  }
  await env.DB.prepare("DELETE FROM codes WHERE email_norm = ?1").bind(a.norm).run();

  account ??= await createAccount(env, a.norm, row.sent_to);
  if (account.email !== row.sent_to) throw wrong;

  let apiKey: string | null = null;
  if (input.key === false && fromOurPage(c)) return { accountId: account.id, apiKey, creditMicro: account.balance_micro, isNew };
  if (!isNew && fromOurPage(c)) {
    const some = await env.DB.prepare("SELECT 1 FROM api_keys WHERE account_id = ?1 LIMIT 1").bind(account.id).first();
    if (!some) apiKey = (await makeKey(env, account.id, "First key")).api_key;
  } else {
    apiKey = (await makeKey(env, account.id, isNew ? "First key" : "From sign-up")).api_key;
  }
  return { accountId: account.id, apiKey, creditMicro: account.balance_micro, isNew };
}

interface CodeRow {
  hash: string;
  sent_to: string;
}

/**
 * The account of an address that somebody else has proved for us (Google), a new one if there is none.
 * Null when it was made with another spelling of the address: a+x@company.com can be another person.
 */
export async function accountOf(c: Ctx, email: unknown): Promise<{ id: string; isNew: boolean } | null> {
  const a = addressOf(email);
  if (isThrowaway(a.norm)) throw bad("Throw-away mail addresses do not work here. Please use a real one.");
  let account = await findAccount(c.env, a.norm);
  const isNew = !account;
  if (!account) {
    if (c.env.API_ON === "off") throw closed();
    await placesForNew(c, a.norm);
    account = await createAccount(c.env, a.norm, a.mail);
  }
  // At Gmail all spellings are one mailbox.
  return account.email === a.mail || a.norm.endsWith("@gmail.com") ? { id: account.id, isNew } : null;
}

/**
 * Compares a guess with the codes that are out for this address. The try is counted first, so that
 * parallel guesses cannot get more than 5. A code belongs to the network that asked for it: a
 * stranger who guesses from somewhere else does not use up its tries. Asking on one device and
 * typing on another works too, but only 5 times a day for each address.
 */
async function guess(c: Ctx, norm: string, hash: string): Promise<CodeRow | null> {
  const { env } = c;
  const net = await networkBucket(c, "code");
  const right = (rows: CodeRow[]) => rows.find((r) => sameHash(r.hash, hash)) ?? null;
  const here = await env.DB.prepare("UPDATE codes SET tries = tries + 1 WHERE email_norm = ?1 AND net = ?2 AND tries < ?3 AND expires_at > ?4 RETURNING hash, sent_to")
    .bind(norm, net, RULES.codeTries, Date.now())
    .all<CodeRow>();
  const mine = right(here.results);
  if (mine) return mine;
  const other = await env.DB.prepare("SELECT hash, sent_to FROM codes WHERE email_norm = ?1 AND net <> ?2 AND tries < ?3 AND expires_at > ?4").bind(norm, net, RULES.codeTries, Date.now()).all<CodeRow>();
  if (!other.results.length) return null;
  const t = await take(env, `guess:${await salted(secret(env, "HASH_SALT"), "code", norm)}`, DAY, RULES.codeTries);
  return t.ok ? right(other.results) : null;
}

interface AccountRow {
  id: string;
  email: string;
  balance_micro: number;
  created_at: number;
}

const findAccount = (env: Env, norm: string) =>
  env.DB.prepare("SELECT id, email, balance_micro, created_at FROM accounts WHERE email_norm = ?1").bind(norm).first<AccountRow>();

/** Counts a new account for its network, its mail domain and the day. Nothing is counted when one of them is full. */
async function placesForNew(c: Ctx, norm: string): Promise<Taken[]> {
  const { env } = c;
  const network = await networkWants(c, "account", RULES.accountsPerNetworkAndDay, RULES.accountsPerWideNetwork);
  // Somebody with a domain of their own has as many addresses as they like.
  const domain = ownDomain(norm);
  const wants = [...network, ...(domain ? [{ bucket: `domain:${await salted(secret(env, "HASH_SALT"), "domain", domain)}`, most: RULES.accountsPerDomainAndDay }] : []), { bucket: "accounts", most: whole(env.NEW_ACCOUNTS_PER_DAY, "NEW_ACCOUNTS_PER_DAY") }];
  const { taken, full } = await takeAll(env, wants, DAY);
  if (!full) return taken;
  if (full.at < network.length) throw slowDown("Your network made as many new accounts today as it can. Please try again tomorrow, or from another network: your code still works there.", full.resetIn);
  if (full.at < wants.length - 1) throw slowDown(`At most ${RULES.accountsPerDomainAndDay} new accounts a day for each mail domain. Please try again tomorrow, or write to us if your whole team wants to start today.`, full.resetIn);
  throw slowDown("So many people signed up today that we have to stop until 00:00 UTC. Please come back tomorrow.", full.resetIn);
}

async function createAccount(env: Env, norm: string, email: string): Promise<AccountRow> {
  const id = randomText(20);
  const once = await salted(secret(env, "HASH_SALT"), "credit", norm);
  const now = Date.now();
  // The fingerprint in credit_given stays when an account is deleted: delete and sign up again is no second dollar.
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO accounts (id, email, email_norm, balance_micro, created_at)
       SELECT ?1, ?2, ?3, CASE WHEN EXISTS (SELECT 1 FROM credit_given WHERE hash = ?4) THEN 0 ELSE ?5 END, ?6 WHERE true
       ON CONFLICT (email_norm) DO NOTHING`,
    ).bind(id, email, norm, once, whole(env.CREDIT_MICRO, "CREDIT_MICRO"), now),
    env.DB.prepare(
      `INSERT INTO ledger (id, account_id, kind, state, delta_micro, created_at)
       SELECT ?2, id, 'credit', 'settled', balance_micro, ?3 FROM accounts WHERE id = ?1 AND balance_micro > 0`,
    ).bind(id, `credit_${id}`, now),
    env.DB.prepare("INSERT INTO credit_given (hash, created_at) SELECT ?2, ?3 FROM accounts WHERE id = ?1 ON CONFLICT DO NOTHING").bind(id, once, now),
  ]);
  return (await findAccount(env, norm))!;
}

// ── Keys ─────────────────────────────────────────────────────────────────────────────────────────

export async function makeKey(env: Env, accountId: string, name: string) {
  const day = await take(env, `newkey:${accountId}`, DAY, RULES.newKeysPerDay);
  if (!day.ok) throw slowDown(`At most ${RULES.newKeysPerDay} new keys a day.`, day.resetIn);
  const apiKey = `ppl_live_${randomText(40)}`;
  const row = { id: `key_${randomText(12)}`, name, last4: apiKey.slice(-4), created_at: Date.now() };
  const { meta } = await env.DB.prepare(
    `INSERT INTO api_keys (id, account_id, hash, last4, name, created_at)
     SELECT ?1, id, ?3, ?4, ?5, ?6 FROM accounts WHERE id = ?2 AND (SELECT COUNT(*) FROM api_keys WHERE account_id = ?2) < ?7`,
  )
    .bind(row.id, accountId, await sha256(apiKey), row.last4, name, row.created_at, RULES.keysPerAccount)
    .run();
  if (meta.changes === 0) throw new ApiError(409, "too_many_keys", `An account can have ${RULES.keysPerAccount} keys. Delete one first.`);
  return { ...row, created_at: new Date(row.created_at).toISOString(), api_key: apiKey };
}

export async function listKeys(env: Env, accountId: string) {
  const { results } = await env.DB.prepare("SELECT id, name, last4, created_at FROM api_keys WHERE account_id = ?1 ORDER BY created_at, id")
    .bind(accountId)
    .all<{ id: string; name: string; last4: string; created_at: number }>();
  return results.map((k) => ({ ...k, created_at: new Date(k.created_at).toISOString() }));
}

/**
 * Somebody signed in deletes any key of theirs, a key only itself. Otherwise whoever steals one key
 * could take the others away. Somebody else's key looks exactly like one that does not exist.
 */
export async function deleteKey(env: Env, by: Caller, id: string): Promise<void> {
  if (!by.bySession && by.bucket !== id) throw new ApiError(401, "no_key", "A key can delete only itself. To delete another one, sign in at /start.");
  const { meta } = await env.DB.prepare("DELETE FROM api_keys WHERE id = ?1 AND account_id = ?2").bind(id, by.accountId).run();
  if (meta.changes === 0) throw new ApiError(404, "not_found", "You have no key with this id.");
}

// ── Who is calling ───────────────────────────────────────────────────────────────────────────────

export interface Caller {
  accountId: string;
  /** What the 30-a-minute limit counts: the key, or the account for our own page. */
  bucket: string;
  bySession: boolean;
  /** Already counted for that limit, when it was looked up for a question. */
  asked?: Taken;
}

export async function callerByKey(c: Ctx, asks = false): Promise<Caller | null> {
  const auth = c.req.headers.get("authorization");
  const given = auth !== null ? auth.replace(/^Bearer\s+/i, "").trim() : c.req.headers.get("x-api-key")?.trim();
  if (given === undefined) return null;
  const row = /^ppl_live_[A-Za-z0-9]{40}$/.test(given)
    ? await whoIs(c.env, "SELECT id, account_id FROM api_keys WHERE hash = ?1", [await sha256(given)], asks)
    : null;
  if (!row) throw new ApiError(401, "bad_key", "This key does not exist or was deleted.");
  return { accountId: row.account_id, bucket: row.id, bySession: false, asked: row.asked };
}

const COOKIE = "__Host-s";

function sessionToken(req: Request): string | null {
  const value = cookieOf(req, COOKIE);
  return value && /^[A-Za-z0-9]{43}$/.test(value) ? value : null;
}

export async function callerBySession(c: Ctx): Promise<Caller | null> {
  const token = sessionToken(c.req);
  if (!token) return null;
  const row = await c.env.DB.prepare("SELECT account_id FROM sessions WHERE hash = ?1 AND expires_at > ?2").bind(await sha256(token), Date.now()).first<{ account_id: string }>();
  return row ? { accountId: row.account_id, bucket: row.account_id, bySession: true } : null;
}

/**
 * A key, or somebody signed in on our page. With only a cookie, everything but plain reading has to
 * come from our own page, so that no other website can act for its visitors.
 */
export async function caller(c: Ctx, o: { cookieReads?: boolean; sessionOnly?: boolean; asks?: boolean } = {}): Promise<Caller> {
  if (!o.sessionOnly) {
    const byKey = await callerByKey(c, o.asks);
    if (byKey) return byKey;
  }
  const bySession = await callerBySession(c);
  if (!bySession) {
    if (o.sessionOnly) throw new ApiError(401, "no_key", "Sign in at /start first. An API key is not enough for this.");
    throw new ApiError(401, "no_key", "Send your key as \"Authorization: Bearer ppl_live_...\". You get one for free at /start.", {}, { "www-authenticate": "Bearer" });
  }
  if (!(o.cookieReads && c.req.method === "GET") && !fromOurPage(c)) {
    throw new ApiError(403, "origin", "This cannot be called from the page of another website.");
  }
  return bySession;
}

/** Always a new token, never one that came with the request: nobody can plant a session. */
export async function startSession(c: Ctx, accountId: string): Promise<void> {
  const old = sessionToken(c.req);
  const token = randomText(43);
  const sql = [c.env.DB.prepare("INSERT INTO sessions (hash, account_id, expires_at) VALUES (?1, ?2, ?3)").bind(await sha256(token), accountId, Date.now() + RULES.sessionDays * DAY)];
  if (old) sql.push(c.env.DB.prepare("DELETE FROM sessions WHERE hash = ?1").bind(await sha256(old)));
  await c.env.DB.batch(sql);
  c.headers.append("set-cookie", `${COOKIE}=${token}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${RULES.sessionDays * 86_400}`);
}

const dropCookie = (c: Ctx) => c.headers.append("set-cookie", `${COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0`);

export async function endSession(c: Ctx): Promise<void> {
  const token = sessionToken(c.req);
  if (token) await c.env.DB.prepare("DELETE FROM sessions WHERE hash = ?1").bind(await sha256(token)).run();
  dropCookie(c);
}

// ── The account itself ───────────────────────────────────────────────────────────────────────────

export async function accountInfo(env: Env, accountId: string) {
  const midnight = Math.floor(Date.now() / DAY) * DAY;
  const [account, spent, asked] = await env.DB.batch<Record<string, number>>([
    env.DB.prepare("SELECT balance_micro, created_at FROM accounts WHERE id = ?1").bind(accountId),
    env.DB.prepare("SELECT COALESCE(-SUM(delta_micro), 0) AS n FROM ledger WHERE account_id = ?1 AND kind = 'question' AND state = 'settled' AND created_at >= ?2").bind(accountId, midnight),
    env.DB.prepare("SELECT COUNT(*) AS n FROM questions WHERE account_id = ?1 AND created_at >= ?2").bind(accountId, midnight),
  ]);
  const row = account!.results[0];
  if (!row) throw new ApiError(401, "bad_key", "This account does not exist any more.");
  return {
    credit_left_usd: usd(row.balance_micro!),
    used_today_usd: usd(spent!.results[0]!.n!),
    questions_today: asked!.results[0]!.n!,
    prices_usd: Object.fromEntries(Object.values(KINDS).map((k) => [k.name, usd(priceOf(env, k))])),
    own_search_key_price_usd: usd(whole(env.OWN_KEY_PRICE_MICRO, "OWN_KEY_PRICE_MICRO")),
    created_at: new Date(row.created_at!).toISOString(),
  };
}

export async function lastQuestions(env: Env, accountId: string) {
  const { results } = await env.DB.prepare("SELECT created_at, kind, website, found, charge_micro FROM questions WHERE account_id = ?1 ORDER BY created_at DESC, id LIMIT 50")
    .bind(accountId)
    .all<{ created_at: number; kind: string; website: string; found: number; charge_micro: number }>();
  return results.map((q) => ({ asked_at: new Date(q.created_at).toISOString(), kind: q.kind, website: q.website, found: q.found === 1, charged_usd: usd(q.charge_micro) }));
}

/** Everything goes at once, and every app is out. What stays is one salted fingerprint, so that the free credit is given once. */
export async function deleteAccount(c: Ctx, accountId: string): Promise<void> {
  const { DB } = c.env;
  await DB.batch([
    DB.prepare("DELETE FROM codes WHERE email_norm = (SELECT email_norm FROM accounts WHERE id = ?1)").bind(accountId),
    DB.prepare("DELETE FROM app_tokens WHERE app_id IN (SELECT id FROM apps WHERE account_id = ?1)").bind(accountId),
    ...["questions", "idempotency", "purchases", "ledger", "api_keys", "sessions", "apps", "app_codes"].map((t) => DB.prepare(`DELETE FROM ${t} WHERE account_id = ?1`).bind(accountId)),
    DB.prepare("DELETE FROM accounts WHERE id = ?1").bind(accountId),
  ]);
  dropCookie(c);
}
