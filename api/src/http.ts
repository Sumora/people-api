import { RULES, type Ctx } from "./env";

/** Every error a caller can see. `docs` is added on the way out. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly more: Record<string, unknown> = {},
    readonly headers: Record<string, string> = {},
  ) {
    super(message);
  }
}

export const bad = (message: string) => new ApiError(400, "bad_request", message);
export const slowDown = (message: string, seconds: number) =>
  new ApiError(429, "slow_down", message, {}, { "retry-after": String(Math.max(1, Math.ceil(seconds))) });

export const closed = () => new ApiError(503, "closed", "This API is having a rest right now. Your credit is safe. Please come back later.", {}, { "retry-after": "3600" });

export function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

export function errorBody(origin: string, e: ApiError): Record<string, unknown> {
  return { error: e.code, message: e.message, docs: `${origin}/docs#error-${e.code}`, ...e.more };
}

/** Reads a body, ours or that of an answer from elsewhere, but never more than 10 KB of it, whatever Content-Length says. */
export async function readText(req: Request | Response, most: number = RULES.bodyBytes): Promise<string> {
  const tooBig = new ApiError(413, "too_big", "The body may have at most 10 KB.");
  if (Number(req.headers.get("content-length") ?? 0) > most) throw tooBig;
  if (!req.body) return "";
  const reader = req.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > most) {
      await reader.cancel();
      throw tooBig;
    }
    parts.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.byteLength;
  }
  return new TextDecoder().decode(all);
}

export async function readObject(req: Request): Promise<Record<string, unknown>> {
  const text = await readText(req);
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw bad("The body has to be JSON.");
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw bad("The body has to be a JSON object.");
  return value as Record<string, unknown>;
}

/** One cookie by its name. Only what we put into them ourselves gets through. */
export function cookieOf(req: Request, name: string): string | null {
  for (const part of (req.headers.get("cookie") ?? "").split(";")) {
    const [key, value] = part.trim().split("=");
    if (key === name && value && /^[A-Za-z0-9._-]+$/.test(value)) return value;
  }
  return null;
}

/** One line of text from outside: trimmed, no control characters, not too long. */
export function line(value: unknown, field: string, max: number, required: true): string;
export function line(value: unknown, field: string, max: number, required?: false): string | null;
export function line(value: unknown, field: string, max: number, required = false): string | null {
  if (value === undefined || value === null || value === "") {
    if (required) throw bad(`"${field}" is missing.`);
    return null;
  }
  if (typeof value !== "string") throw bad(`"${field}" has to be text.`);
  const clean = value.replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, " ").replace(/\s+/g, " ").trim();
  if (clean.length > max) throw bad(`"${field}" may have at most ${max} characters.`);
  if (!clean && required) throw bad(`"${field}" is missing.`);
  return clean || null;
}

/** Did our own page send this? Browsers put Origin on every POST and DELETE; no script can change it. */
export const fromOurPage = (c: Ctx): boolean => c.req.headers.get("origin") === c.url.origin;

/** Another website may not send its visitors here. No Origin at all is a program, not a browser. */
export function refuseOtherSites(c: Ctx): void {
  if (c.req.headers.has("origin") && !fromOurPage(c)) {
    throw new ApiError(403, "origin", "This cannot be called from the page of another website.");
  }
}

/**
 * The caller's network address. Only Cloudflare's own header counts: everything else can be made up
 * by the caller. An IPv6 customer owns a whole /64, so the /64 counts as one address. With `wide` it
 * is the /48: a rented server or a free tunnel can have all 65,536 networks in there.
 */
export function network(req: Request, wide = false): string {
  const ip = (req.headers.get("cf-connecting-ip") ?? "").trim().toLowerCase();
  if (!ip) return "unknown";
  if (!ip.includes(":")) return ip;
  const v4 = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (v4) return v4[1]!;
  const [head = "", tail] = ip.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  return groups.slice(0, wide ? 3 : 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":") + (wide ? "::/48" : "::/64");
}
