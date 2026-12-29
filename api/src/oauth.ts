import { callerBySession, caller, type Caller } from "./accounts";
import { findClient, isListed, mayGoTo, refuse, shown, type Client, type Shown } from "./clients";
import { randomText, s256, salted, sameHash, seal, sha256, unseal } from "./crypto";
import { DAY, MINUTE, RULES, secret, type Ctx, type Env } from "./env";
import { ApiError, bad, readObject, readText, slowDown } from "./http";
import { take, whoIs } from "./limits";
import * as pages from "./pages/authorize";
import { PRODUCT } from "./words";

/**
 * Signing in to the MCP server without a key: OAuth 2.1 as the Model Context Protocol wants it. Only the
 * authorization code with PKCE (S256), and only for apps that keep no secret. A token is good for /mcp alone,
 * where all one can do is ask: keys, buying and the account need our own page.
 */
const SCOPE = "ask";
const resourceOf = (c: Ctx): string => `${c.url.origin}/mcp`;

// ── What apps read first ─────────────────────────────────────────────────────────────────────────

/** RFC 9728 */
export const resourceMetadata = (c: Ctx) => ({
  resource: resourceOf(c),
  resource_name: PRODUCT,
  authorization_servers: [c.url.origin],
  scopes_supported: [SCOPE],
  bearer_methods_supported: ["header"],
  resource_documentation: `${c.url.origin}/docs`,
  resource_policy_uri: `${c.url.origin}/privacy`,
  resource_tos_uri: `${c.url.origin}/terms`,
});

/** RFC 8414 */
export const serverMetadata = (c: Ctx) => ({
  issuer: c.url.origin,
  authorization_endpoint: `${c.url.origin}/authorize`,
  token_endpoint: `${c.url.origin}/token`,
  registration_endpoint: `${c.url.origin}/register`,
  revocation_endpoint: `${c.url.origin}/revoke`,
  scopes_supported: [SCOPE],
  response_types_supported: ["code"],
  response_modes_supported: ["query"],
  grant_types_supported: ["authorization_code", "refresh_token"],
  token_endpoint_auth_methods_supported: ["none"],
  revocation_endpoint_auth_methods_supported: ["none"],
  code_challenge_methods_supported: ["S256"],
  authorization_response_iss_parameter_supported: true,
  client_id_metadata_document_supported: true,
  service_documentation: `${c.url.origin}/docs`,
  op_policy_uri: `${c.url.origin}/privacy`,
  op_tos_uri: `${c.url.origin}/terms`,
});

/** The header of a 401 that makes an app open the sign-in page. */
export const signInHeader = (c: Ctx, dead: boolean): string =>
  `Bearer ${dead ? 'error="invalid_token", error_description="This key or token does not work any more", ' : ""}resource_metadata="${c.url.origin}/.well-known/oauth-protected-resource/mcp", scope="${SCOPE}"`;

// ── The page: who asks, and may they? ────────────────────────────────────────────────────────────

interface Asked {
  client: Client;
  /** Where the browser goes with the answer. */
  to: string;
  state: string | null;
  challenge: string;
}

/** What Allow and No send along. Sealed, so it is what the person has seen, and only for them. */
interface Ticket {
  account: string;
  client: string;
  name: string;
  place: string;
  sure: boolean;
  to: string;
  state: string | null;
  challenge: string;
  until: number;
}

/** The answer to the app stands in its address, always with our own name (RFC 9207). */
function answerTo(c: Ctx, to: string, state: string | null, more: Record<string, string>): string {
  const q = new URLSearchParams({ ...more, ...(state !== null && { state }), iss: c.url.origin });
  return `${to}${to.includes("?") ? "&" : "?"}${q}`;
}

/** Until we know the app and the address, nothing leads back to it. After that a mistake comes with a link to press: nobody is sent on by themselves. */
async function readAsk(c: Ctx, q: URLSearchParams): Promise<Asked> {
  const one = (name: string): string | null => {
    const all = q.getAll(name);
    if (all.length > 1) throw bad(`Your app sent "${name}" twice.`);
    return all[0] ?? null;
  };
  const id = one("client_id");
  if (!id) throw bad("This page opens by itself when you connect an app. Add our address in your app first.");
  const client = await findClient(c, id);
  const to = one("redirect_uri") ?? (client.uris.length === 1 ? client.uris[0]! : "");
  if (!mayGoTo(to, c.url.hostname) || !isListed(client, to)) throw bad("Your app wants the answer at an address that it did not name before. So we stop here.");

  const state = one("state");
  if ((state?.length ?? 0) > 4_000) throw bad("Your app sent a state that is too long.");
  const no = (error: string, message: string) => new ApiError(400, error, message, { back: answerTo(c, to, state, { error, error_description: message }) });
  if (one("response_type") !== "code") throw no("unsupported_response_type", "Only response_type=code is possible here.");
  if ((one("response_mode") ?? "query") !== "query") throw no("invalid_request", "Only response_mode=query is possible here.");
  const challenge = one("code_challenge") ?? "";
  if (one("code_challenge_method") !== "S256" || !/^[A-Za-z0-9_-]{43}$/.test(challenge)) throw no("invalid_request", "PKCE with code_challenge_method=S256 is needed.");
  if (!q.getAll("resource").every((r) => isUs(c, r))) throw no("invalid_target", "The resource has to be this MCP server.");
  return { client, to, state, challenge };
}

const isUs = (c: Ctx, resource: string): boolean => URL.canParse(resource) && new URL(resource).href.replace(/\/$/, "") === resourceOf(c);

export async function authorize(c: Ctx): Promise<Response> {
  // Some apps open this page in a small window and wait for it there. The usual header would cut the two apart.
  c.headers.set("cross-origin-opener-policy", "unsafe-none");
  let asked: Asked;
  try {
    asked = await readAsk(c, c.url.searchParams);
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    for (const [name, value] of Object.entries(e.headers)) c.headers.set(name, value);
    return pages.cannot(c, e, typeof e.more.back === "string" ? e.more.back : null);
  }
  const { client, to, state, challenge } = asked;
  const app = shown(client, to);
  const by = await callerBySession(c);
  if (!by) return pages.signInFirst(c, app);
  const me = (await c.env.DB.prepare("SELECT email, balance_micro FROM accounts WHERE id = ?1").bind(by.accountId).first<{ email: string; balance_micro: number }>())!;
  const ticket: Ticket = { account: by.accountId, client: client.id, name: nameFor(app), place: app.place, sure: app.sure || app.local, to, state, challenge, until: Date.now() + RULES.allowMinutes * MINUTE };
  return pages.consent(c, app, me.email, me.balance_micro, await seal(secret(c.env, "HASH_SALT"), "allow", ticket));
}

/** For the list on /app. A name we cannot stand for has quotes. */
const nameFor = (app: Shown): string => (app.claims ? `“${app.claims}”` : app.title.replace(/^a(?=n? )/, "A"));

/** Allow or No. Needs the session, our own page (Origin) and the ticket of this person. */
export async function decide(c: Ctx): Promise<{ to: string; go: boolean }> {
  const by = await caller(c, { sessionOnly: true });
  const { ticket, allow } = await readObject(c.req);
  const t = await unseal<Ticket>(secret(c.env, "HASH_SALT"), "allow", ticket);
  if (!t || t.until <= Date.now() || t.account !== by.accountId) throw bad("This page is too old. Go back to your app and connect again.");
  // Who says no is not sent to a website that we do not know. They get a link.
  if (allow !== true) return { to: answerTo(c, t.to, t.state, { error: "access_denied" }), go: t.sure };

  const day = await take(c.env, `allow:${by.accountId}`, DAY, RULES.allowsPerDay);
  if (!day.ok) throw slowDown(`At most ${RULES.allowsPerDay} new connections a day.`, day.resetIn);
  const code = randomText(43);
  await c.env.DB.prepare("INSERT INTO app_codes (hash, account_id, client_id, name, place, redirect_uri, challenge, resource, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)")
    .bind(await sha256(code), by.accountId, t.client, t.name, t.place, t.to, t.challenge, resourceOf(c), Date.now() + RULES.appCodeSeconds * 1000)
    .run();
  return { to: answerTo(c, t.to, t.state, { code }), go: true };
}

// ── Tokens ───────────────────────────────────────────────────────────────────────────────────────

async function readForm(c: Ctx): Promise<(name: string) => string> {
  if (!/^application\/x-www-form-urlencoded\b/i.test(c.req.headers.get("content-type") ?? "")) throw refuse("invalid_request", "Send the fields as application/x-www-form-urlencoded.");
  if (c.req.headers.has("authorization")) throw refuse("invalid_client", "Apps have no secret here. Send only client_id.", 401, { "www-authenticate": "Basic" });
  const form = new URLSearchParams(await readText(c.req));
  for (const name of new Set(form.keys())) if (name !== "resource" && form.getAll(name).length > 1) throw refuse("invalid_request", "A field stands there twice.");
  if (!form.getAll("resource").every((r) => isUs(c, r))) throw refuse("invalid_target", "The resource has to be this MCP server.");
  if (!form.get("client_id")) throw refuse("invalid_client", "client_id is missing.", 401);
  return (name) => form.get(name) ?? "";
}

export async function token(c: Ctx) {
  const field = await readForm(c);
  const type = field("grant_type");
  if (type === "authorization_code") return redeem(c, field);
  if (type === "refresh_token") return refresh(c, field);
  throw refuse(type ? "unsupported_grant_type" : "invalid_request", "grant_type has to be authorization_code or refresh_token.");
}

const REFRESH = /^ppl_rt_([A-Za-z0-9]{20})[A-Za-z0-9]{32}([0-9a-f]{20})$/;
const markOf = async (env: Env, text: string) => (await salted(secret(env, "HASH_SALT"), "refresh", text)).slice(0, 20);

/**
 * A new pair. The refresh token says which app it belongs to, and has a mark so that nobody can make one up.
 * The one after `last` always comes out the same, so that two calls at the same moment get the same.
 */
async function newPair(env: Env, appId: string, last?: string) {
  const access = `ppl_at_${randomText(43)}`;
  const text = `ppl_rt_${appId}${last ? (await salted(secret(env, "HASH_SALT"), "next", last)).slice(0, 32) : randomText(32)}`;
  const refreshToken = text + (await markOf(env, text));
  return {
    accessHash: await sha256(access),
    refreshHash: await sha256(refreshToken),
    accessUntil: Date.now() + RULES.appTokenSeconds * 1000,
    until: Date.now() + RULES.appDays * DAY,
    said: { access_token: access, token_type: "Bearer", expires_in: RULES.appTokenSeconds, refresh_token: refreshToken, scope: SCOPE },
  };
}

const end = (env: Env, appId: string) => env.DB.prepare("DELETE FROM apps WHERE id = ?1").bind(appId).run();

async function redeem(c: Ctx, field: (name: string) => string) {
  const { DB } = c.env;
  const no = refuse("invalid_grant", "This code is wrong, too old, used, or not for this app.");
  const hash = await sha256(field("code"));
  const row = await DB.prepare("SELECT client_id, redirect_uri, challenge, resource, app_id, expires_at FROM app_codes WHERE hash = ?1")
    .bind(hash)
    .first<{ client_id: string; redirect_uri: string; challenge: string; resource: string; app_id: string | null; expires_at: number }>();
  if (!row || row.client_id !== field("client_id") || row.resource !== resourceOf(c)) throw no;
  // OAuth 2.0 sends the address again, 2.1 no longer does. If it is there, it has to be the same.
  if (field("redirect_uri") && field("redirect_uri") !== row.redirect_uri) throw no;
  const verifier = field("code_verifier");
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) || !sameHash(await s256(verifier), row.challenge)) throw no;
  // Only now: somebody who has the code but not the verifier must not be able to end anything.
  if (row.app_id) {
    await end(c.env, row.app_id);
    throw no;
  }
  if (row.expires_at <= Date.now()) throw no;

  const id = randomText(20);
  const pair = await newPair(c.env, id);
  // Whoever writes their number into the line has used the code. All of it counts, or nothing.
  const [used, made] = await DB.batch([
    DB.prepare("UPDATE app_codes SET app_id = ?2 WHERE hash = ?1 AND app_id IS NULL").bind(hash, id),
    DB.prepare(
      `INSERT INTO apps (id, account_id, client_id, name, place, resource, refresh_hash, created_at, expires_at)
       SELECT ?2, account_id, client_id, name, place, resource, ?3, ?4, ?5 FROM app_codes WHERE hash = ?1 AND app_id = ?2 AND account_id IN (SELECT id FROM accounts)`,
    ).bind(hash, id, pair.refreshHash, Date.now(), pair.until),
    DB.prepare("INSERT INTO app_tokens (hash, app_id, expires_at) SELECT ?2, id, ?3 FROM apps WHERE id = ?1").bind(id, pair.accessHash, pair.accessUntil),
    // Above the limit the ones go that were silent for the longest time.
    DB.prepare(
      `DELETE FROM apps WHERE account_id = (SELECT account_id FROM apps WHERE id = ?1)
       AND id NOT IN (SELECT id FROM apps WHERE account_id = (SELECT account_id FROM apps WHERE id = ?1) ORDER BY id = ?1 DESC, expires_at DESC LIMIT ?2)`,
    ).bind(id, RULES.appsPerAccount),
  ]);
  if (used!.meta.changes === 0) await DB.prepare("DELETE FROM apps WHERE id = (SELECT app_id FROM app_codes WHERE hash = ?1)").bind(hash).run();
  if (used!.meta.changes === 0 || made!.meta.changes === 0) throw no;
  return pair.said;
}

interface AppRow {
  id: string;
  client_id: string;
  refresh_hash: string;
  expires_at: number;
}

/** The app behind a refresh token that we made at some time, whether it is still the newest or not. */
async function appOf(env: Env, given: string): Promise<AppRow | null> {
  const [, id, mark] = given.match(REFRESH) ?? [];
  if (!id || !sameHash(await markOf(env, given.slice(0, -20)), mark!)) return null;
  return env.DB.prepare("SELECT id, client_id, refresh_hash, expires_at FROM apps WHERE id = ?1").bind(id).first<AppRow>();
}

async function refresh(c: Ctx, field: (name: string) => string) {
  const { DB } = c.env;
  const no = refuse("invalid_grant", "This refresh token does not work any more. Sign in again.");
  const given = field("refresh_token");
  const app = await appOf(c.env, given);
  if (!app || app.client_id !== field("client_id") || app.expires_at <= Date.now()) throw no;
  const hash = await sha256(given);
  const pair = await newPair(c.env, app.id, given);
  // An app that asks two things at once, or did not get our answer, sends the same token again. For a moment it gets the same new one.
  const turnedAt = app.expires_at - RULES.appDays * DAY;
  const justTurned = sameHash(pair.refreshHash, app.refresh_hash) && Date.now() < turnedAt + RULES.refreshAgainSeconds * 1000;
  // Later an old one means that two have it, and one of them is a thief. Nobody can tell which, so both are out.
  if (!sameHash(hash, app.refresh_hash) && !justTurned) {
    await end(c.env, app.id);
    throw no;
  }
  const minute = await take(c.env, `refresh:${app.id}`, MINUTE, RULES.refreshesPerMinute);
  if (!minute.ok) throw slowDown("Too many new tokens in one minute.", minute.resetIn);
  const [, made] = await DB.batch([
    DB.prepare("UPDATE apps SET refresh_hash = ?3, expires_at = ?4 WHERE id = ?1 AND refresh_hash = ?2").bind(app.id, hash, pair.refreshHash, pair.until),
    // Also for the second of two calls at the same moment: the first has put the same hash there.
    DB.prepare("INSERT INTO app_tokens (hash, app_id, expires_at) SELECT ?3, id, ?4 FROM apps WHERE id = ?1 AND refresh_hash = ?2").bind(app.id, pair.refreshHash, pair.accessHash, pair.accessUntil),
  ]);
  if (made!.meta.changes === 0) {
    await end(c.env, app.id);
    throw no;
  }
  return pair.said;
}

/** RFC 7009. A refresh token ends the app, an access token only itself. One that we do not know is as good as gone. */
export async function revoke(c: Ctx): Promise<Response> {
  const field = await readForm(c);
  const given = field("token");
  if (!given) throw refuse("invalid_request", "token is missing.");
  const app = await appOf(c.env, given);
  if (app?.client_id === field("client_id")) await end(c.env, app.id);
  await c.env.DB.prepare("DELETE FROM app_tokens WHERE hash = ?1 AND app_id IN (SELECT id FROM apps WHERE client_id = ?2)").bind(await sha256(given), field("client_id")).run();
  return new Response(null, { status: 200, headers: { "cache-control": "no-store" } });
}

// ── Using a token, and the list on /app ──────────────────────────────────────────────────────────

/** Null when it is not one of ours for this address, or when its time is over. Each app counts for the limits like a key. */
export async function callerByToken(c: Ctx, given: string, asks = false): Promise<Caller | null> {
  if (!/^ppl_at_[A-Za-z0-9]{43}$/.test(given)) return null;
  const sql = "SELECT a.id, a.account_id FROM app_tokens t JOIN apps a ON a.id = t.app_id WHERE t.hash = ?1 AND t.expires_at > ?2 AND a.resource = ?3";
  const row = await whoIs(c.env, sql, [await sha256(given), Date.now(), resourceOf(c)], asks);
  return row ? { accountId: row.account_id, bucket: row.id, bySession: false, asked: row.asked } : null;
}

export async function listApps(env: Env, accountId: string) {
  const { results } = await env.DB.prepare("SELECT id, name, place, created_at FROM apps WHERE account_id = ?1 AND expires_at > ?2 ORDER BY created_at, id")
    .bind(accountId, Date.now())
    .all<{ id: string; name: string; place: string; created_at: number }>();
  return results.map((a) => ({ ...a, created_at: new Date(a.created_at).toISOString() }));
}

export async function endApp(env: Env, accountId: string, id: string): Promise<void> {
  const { meta } = await env.DB.prepare("DELETE FROM apps WHERE id = ?1 AND account_id = ?2").bind(id, accountId).run();
  if (meta.changes === 0) throw new ApiError(404, "not_found", "You have no connected app with this id.");
}
