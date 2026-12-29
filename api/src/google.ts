import { accountOf, startSession } from "./accounts";
import { randomText, s256, seal, unseal } from "./crypto";
import { MINUTE, RULES, secret, type Ctx, type Env } from "./env";
import { ApiError, bad, cookieOf, fromOurPage, readObject, slowDown } from "./http";
import { networkBucket, take } from "./limits";

/**
 * "Continue with Google", a second door to the same account (OpenID Connect with state, nonce and PKCE). It is
 * there only when both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are set. We take the address and nothing else.
 */
export const hasGoogle = (env: Env): boolean => Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);

const COOKIE = "__Host-g";
const callback = (c: Ctx): string => `${c.url.origin}/signin/google/callback`;

/** What has to be the same when somebody comes back. It waits in the browser, sealed. */
interface Kept {
  state: string;
  nonce: string;
  verifier: string;
  back: string;
  until: number;
}

/** Only to our own two places, never to an address from outside. */
function backTo(c: Ctx, wanted: unknown): string {
  if (typeof wanted !== "string" || !URL.canParse(wanted, c.url.origin)) return "/app";
  const u = new URL(wanted, c.url.origin);
  return u.origin === c.url.origin && u.pathname === "/authorize" ? `/authorize${u.search}` : "/app";
}

/** Gives our page the address at Google to go to. */
export async function toGoogle(c: Ctx): Promise<{ to: string }> {
  if (!hasGoogle(c.env)) throw new ApiError(404, "not_found", "There is nothing at this address.");
  if (!fromOurPage(c)) throw new ApiError(403, "origin", "This cannot be called from the page of another website.");
  const minute = await take(c.env, await networkBucket(c, "google"), MINUTE, RULES.googlePerMinute);
  if (!minute.ok) throw slowDown("Too many tries from your network. Please wait a minute.", minute.resetIn);
  const kept: Kept = { state: randomText(32), nonce: randomText(32), verifier: randomText(64), back: backTo(c, (await readObject(c.req)).back), until: Date.now() + RULES.allowMinutes * MINUTE };
  const sealed = await seal(secret(c.env, "HASH_SALT"), "google", kept);
  // A browser drops a cookie above 4 KB without a word.
  if (sealed.length > 3_800) throw bad("Your app sent too much for this. Please use the code by e-mail.");
  c.headers.append("set-cookie", `${COOKIE}=${sealed}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${RULES.allowMinutes * 60}`);
  const q = new URLSearchParams({
    client_id: c.env.GOOGLE_CLIENT_ID!,
    redirect_uri: callback(c),
    response_type: "code",
    scope: "openid email",
    state: kept.state,
    nonce: kept.nonce,
    code_challenge: await s256(kept.verifier),
    code_challenge_method: "S256",
    prompt: "select_account",
  });
  return { to: `https://accounts.google.com/o/oauth2/v2/auth?${q}` };
}

/** Google sends the browser back to here. */
export async function googleBack(c: Ctx): Promise<Response> {
  if (!hasGoogle(c.env)) throw new ApiError(404, "not_found", "There is nothing at this address.");
  c.headers.set("cross-origin-opener-policy", "unsafe-none");
  c.headers.append("set-cookie", `${COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0`);
  const go = (to: string) => new Response(null, { status: 303, headers: { location: to, "cache-control": "no-store" } });

  const q = c.url.searchParams;
  const kept = await unseal<Kept>(secret(c.env, "HASH_SALT"), "google", cookieOf(c.req, COOKIE));
  // Without this somebody could sign you in to their own account.
  if (!kept || kept.until <= Date.now() || q.get("state") !== kept.state) throw bad("This took too long, or it began in another window. Please start again.");
  const no = (message: string) => new ApiError(400, "bad_request", message, { again: kept.back === "/app" ? "/start" : kept.back });
  const code = q.get("code");
  if (!code) return go(kept.back); // they pressed Cancel at Google

  const who = await askGoogle(c, code, kept);
  if (!who) throw no("Google did not tell us who you are. Please try again, or use the code by e-mail.");
  // Google knows that an address is yours when it runs the mailbox. For all others it once sent a mail there, maybe years ago.
  const itsOwn = who.email_verified === true && typeof who.email === "string" && (/@(gmail|googlemail)\.com$/i.test(who.email) || Boolean(who.hd));
  if (!itsOwn) throw no("Google does not run the mailbox of this address, so it cannot stand for it. Please use the code by e-mail.");
  const account = await accountOf(c, who.email);
  if (!account) throw no("You have an account with another spelling of this address. Please use the code by e-mail.");
  await startSession(c, account.id);
  return go(kept.back);
}

/** The answer comes straight from Google over TLS, so its signature needs no second look (OpenID Connect Core, 3.1.3.7). Everything else does. */
async function askGoogle(c: Ctx, code: string, kept: Kept): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: callback(c), client_id: c.env.GOOGLE_CLIENT_ID!, client_secret: c.env.GOOGLE_CLIENT_SECRET!, code_verifier: kept.verifier }),
      signal: AbortSignal.timeout(10_000),
    });
    const said = await res.json<{ id_token?: string }>();
    if (!res.ok) {
      console.error(`Google answered ${res.status}`);
      return null;
    }
    const part = said.id_token!.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/");
    const who = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(part), (ch) => ch.charCodeAt(0)))) as Record<string, unknown>;
    const good = ["https://accounts.google.com", "accounts.google.com"].includes(String(who.iss)) && who.aud === c.env.GOOGLE_CLIENT_ID && Number(who.exp) * 1000 > Date.now() && who.nonce === kept.nonce;
    return good ? who : null;
  } catch {
    console.error("Google could not be understood");
    return null;
  }
}
