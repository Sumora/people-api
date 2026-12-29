import { parse } from "tldts";
import { seal, unseal } from "./crypto";
import { MINUTE, RULES, secret, type Ctx } from "./env";
import { ApiError, bad, line, readObject, readText, slowDown } from "./http";
import { networkBucket, take } from "./limits";

/**
 * Which app wants to sign in? Nobody has to ask us first, so an app can call itself what it likes. What counts is
 * the address the browser goes back to: only its owner gets the code. A name that nobody stands for is only quoted.
 */
export interface Client {
  id: string;
  /** What it calls itself. */
  name: string | null;
  uris: string[];
}

/**
 * Apps whose makers publish these files (all read on 29 December 2026). The file at `id` counts. This copy says which
 * name belongs to which address, and stands in when the file cannot be read.
 */
const KNOWN: (Client & { name: string })[] = [
  { id: "https://claude.ai/oauth/mcp-oauth-client-metadata", name: "Claude", uris: ["https://claude.ai/api/mcp/auth_callback"] },
  { id: "https://claude.ai/oauth/claude-code-client-metadata", name: "Claude Code", uris: ["http://localhost/callback", "http://127.0.0.1/callback"] },
  { id: "https://chatgpt.com/oauth/client.json", name: "ChatGPT", uris: ["https://chatgpt.com/connector_platform_oauth_redirect"] },
  { id: "https://chatgpt.com/oauth/codex/client.json", name: "Codex", uris: ["http://127.0.0.1/callback", "http://localhost/callback"] },
  { id: "https://vscode.dev/oauth/client-metadata.json", name: "Visual Studio Code", uris: ["http://127.0.0.1:33418/", "https://vscode.dev/redirect"] },
  { id: "https://cursor.com/oauth/mcp-client.json", name: "Cursor", uris: ["https://www.cursor.com/agents/mcp/oauth/callback", "http://localhost:8787/callback", "http://127.0.0.1:8787/callback"] },
];

const LOOPBACK = /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?(?=[/?]|$)/;
/** Older versions of Cursor. A name without a dot belongs to nobody (RFC 8252, 7.1), so it is the only one. */
const CURSOR = "cursor://anysphere.cursor-mcp/oauth/callback";

/** Hands the code on to whatever "state" says: a program on any port, any extension, any github.dev page. So nobody stands behind it. */
const PASSES_ON = "https://vscode.dev/redirect";

export const isLocal = (uri: string): boolean => LOOPBACK.test(uri);
const siteOf = (host: string): string => parse(host, { allowPrivateDomains: true }).domain ?? host;

/** May a browser be sent there at all? https, a program on the same computer, or an app that is named like a domain. Never our own pages. */
export function mayGoTo(uri: unknown, ours: string): uri is string {
  if (typeof uri !== "string" || uri.length > 500 || !/^[\x21-\x7e]+$/.test(uri) || /[\\#"<>]/.test(uri) || !URL.canParse(uri)) return false;
  const u = new URL(uri);
  if (u.username || u.password) return false;
  if (u.protocol === "https:") return uri.startsWith("https://") && u.hostname.replace(/\.$/, "") !== ours;
  if (u.protocol === "http:") return isLocal(uri);
  return uri === CURSOR || /^[a-z][a-z0-9+-]*(\.[a-z0-9+-]+)+:\//.test(uri);
}

/** Letter for letter the same. Only a program on the same computer may take another port each time (RFC 8252, 7.3). */
const samePlace = (a: string, b: string): boolean => {
  const portless = (uri: string) => (isLocal(uri) ? uri.replace(/^(http:\/\/(?:\[::1\]|[^:/?]+)):\d+/, "$1") : uri);
  return portless(a) === portless(b);
};
export const isListed = (client: Client, uri: string): boolean => client.uris.some((u) => samePlace(u, uri));

/** Without curly quotes: we put our own around it, and nothing in it may look like our words after them. */
const nameOf = (value: unknown): string | null => (typeof value === "string" ? line(value.slice(0, 60).replace(/[\p{Pi}\p{Pf}\u201e]+/gu, " "), "client_name", 60) : null);
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v) => typeof v === "string") : []);

// ── Registration (RFC 7591) ──────────────────────────────────────────────────────────────────────

/** An error in the words of OAuth. */
export const refuse = (error: string, description: string, status = 400, headers: Record<string, string> = {}) =>
  new ApiError(status, error, description, { error_description: description, docs: undefined }, { "cache-control": "no-store", ...headers });

/**
 * Nothing is stored: the client_id is the registration itself, sealed (RFC 7591, A.5.2). So nobody can fill our
 * database with apps, and an app never gets to hear that we have forgotten it.
 */
export async function register(c: Ctx) {
  const minute = await take(c.env, await networkBucket(c, "register"), MINUTE, RULES.registrationsPerMinute);
  if (!minute.ok) throw slowDown("Too many apps were registered from your network. Please wait a minute.", minute.resetIn);
  const wants = await readObject(c.req).catch((e) => {
    throw e instanceof ApiError && e.status === 400 ? refuse("invalid_client_metadata", e.message) : e;
  });
  // An address we would never send anybody to is left out. The answer says which ones count.
  const uris = [...new Set(strings(wants.redirect_uris).filter((u) => mayGoTo(u, c.url.hostname)))];
  if (!uris.length) throw refuse("invalid_redirect_uri", "redirect_uris needs at least one address with https, on localhost, or with a scheme like com.example.app.");
  if (wants.grant_types !== undefined && !strings(wants.grant_types).includes("authorization_code")) throw refuse("invalid_client_metadata", "Only authorization_code and refresh_token are possible here.");
  const name = nameOf(wants.client_name);
  const id = await seal(secret(c.env, "HASH_SALT"), "client", [name, ...uris]);
  if (id.length > 2_000) throw refuse("invalid_client_metadata", "That is too much. Please send fewer or shorter redirect_uris.");
  return {
    client_id: id,
    ...(name && { client_name: name }),
    redirect_uris: uris,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  };
}

// ── Looking an app up ────────────────────────────────────────────────────────────────────────────

export async function findClient(c: Ctx, id: string): Promise<Client> {
  if (!id.startsWith("https://")) {
    const sealed = await unseal<[string | null, ...string[]]>(secret(c.env, "HASH_SALT"), "client", id);
    if (!sealed) throw bad("We do not know the app that sent you here. Remove the connection in your app and add it again.");
    const [name, ...uris] = sealed;
    return { id, name, uris };
  }
  const file = await readFile(c, id);
  const known = KNOWN.find((k) => k.id === id);
  if (!file && !known) throw bad("The app that sent you here has a file that says who it is, but we could not read it. Please try again later.");
  return file ?? known!;
}

/**
 * The client_id is the address of a file about the app (Client ID Metadata Document). It is the one address from
 * outside that the Worker opens, so it has to be a plain https address at a public domain name that is not ours,
 * and it may neither send us on nor be long. Null when it could not be read this time.
 */
async function readFile(c: Ctx, id: string): Promise<Client | null> {
  const url = URL.canParse(id) ? new URL(id) : null;
  const host = parse(url?.hostname ?? "");
  // The same as when we write it: no other port, no dots in the path, no name and password.
  if (!url || url.href !== id || id.length > 500 || url.pathname === "/" || url.search || url.hash || url.port || url.username || url.password) throw bad("The app that sent you here does not say who it is in a way we can read.");
  if (host.isIp || !host.isIcann || !host.domain || host.domain === parse(c.url.hostname).domain) throw bad("The app that sent you here has no public address of its own.");
  const minute = await take(c.env, await networkBucket(c, "look"), MINUTE, RULES.appLooksPerMinute);
  if (!minute.ok) throw slowDown("Too many apps were looked up from your network. Please wait a minute.", minute.resetIn);

  let file: Record<string, unknown>;
  try {
    const res = await fetch(id, { headers: { accept: "application/json" }, redirect: "manual", signal: AbortSignal.timeout(5_000) });
    if (res.status !== 200) return await res.body?.cancel(), null;
    file = JSON.parse(await readText(res, RULES.appFileBytes));
  } catch {
    return null;
  }
  const uris = strings(file?.redirect_uris).filter((u) => mayGoTo(u, c.url.hostname));
  const methods = file?.token_endpoint_auth_methods_supported ?? [file?.token_endpoint_auth_method ?? "none"];
  const good = file?.client_id === id && !("client_secret" in file) && uris.length > 0 && strings(methods).includes("none") && strings(file.grant_types ?? ["authorization_code"]).includes("authorization_code") && strings(file.response_types ?? ["code"]).includes("code");
  if (!good) throw bad("The file about the app that sent you here is not right. Its makers have to mend it.");
  return { id, name: nameOf(file.client_name), uris };
}

// ── What we show ─────────────────────────────────────────────────────────────────────────────────

export interface Shown {
  /** What we can stand for: a known name, the domain it goes back to, or just "a program on your computer". */
  title: string;
  /** What it calls itself, if that is something else. */
  claims: string | null;
  /** The host the browser goes back to, or where the app is. */
  place: string;
  local: boolean;
  /** Its maker's own address, which nobody else can receive anything at. */
  sure: boolean;
}

export function shown(client: Client, to: string): Shown {
  const web = to.startsWith("https:");
  const local = !web;
  const place = web ? new URL(to).hostname : isLocal(to) ? "your computer" : "your device";
  const known = to === PASSES_ON ? undefined : web || to === CURSOR ? (to === CURSOR ? "Cursor" : KNOWN.find((k) => k.uris.includes(to))?.name) : KNOWN.find((k) => k.id === client.id)?.name;
  const title = known ?? (web ? siteOf(place) : client.id.startsWith("https://") ? siteOf(new URL(client.id).hostname) : isLocal(to) ? "a program on your computer" : "an app on your device");
  return { title, claims: known || !client.name || client.name === title ? null : client.name, place, local, sure: web && known !== undefined };
}
