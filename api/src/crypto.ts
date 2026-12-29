const enc = new TextEncoder();
const hex = (b: ArrayBuffer): string => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");

export async function sha256(text: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", enc.encode(text)));
}

/** Salted hash. `use` keeps hashes made for one thing from meaning something elsewhere. */
export async function salted(salt: string, use: string, text: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(salt), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, enc.encode(`${use}\n${text}`)));
}

/** Compares two hashes without telling by the time taken where they differ. */
export function sameHash(a: string, b: string): boolean {
  const x = enc.encode(a);
  const y = enc.encode(b);
  return x.byteLength === y.byteLength && crypto.subtle.timingSafeEqual(x, y);
}

const BASE62 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

/** Random letters, each of the 62 equally likely (bytes of 248 and more are thrown away). */
export function randomText(length: number): string {
  let out = "";
  while (out.length < length) {
    for (const b of crypto.getRandomValues(new Uint8Array(length))) {
      if (b < 248 && out.length < length) out += BASE62[b % 62];
    }
  }
  return out;
}

export function randomCode(): string {
  for (;;) {
    const n = crypto.getRandomValues(new Uint32Array(1))[0]!;
    if (n < 4_294_000_000) return String(n % 1_000_000).padStart(6, "0");
  }
}

const base64url = (b: Uint8Array): string => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** What PKCE calls S256. */
export async function s256(text: string): Promise<string> {
  return base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(text))));
}

/**
 * Hands something out that has to come back unchanged. Everybody can read it, nobody else can make or
 * change it. `use` keeps what was sealed for one thing from being taken for another.
 */
export async function seal(salt: string, use: string, value: unknown): Promise<string> {
  const text = base64url(enc.encode(JSON.stringify(value)));
  return `${text}.${(await salted(salt, `seal ${use}`, text)).slice(0, 40)}`;
}

export async function unseal<T>(salt: string, use: string, sealed: unknown): Promise<T | null> {
  if (typeof sealed !== "string") return null;
  const [text = "", mark = "", more] = sealed.split(".");
  if (more !== undefined || !sameHash((await salted(salt, `seal ${use}`, text)).slice(0, 40), mark)) return null;
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (ch) => ch.charCodeAt(0)))) as T;
}
