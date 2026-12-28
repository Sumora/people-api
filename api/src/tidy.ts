import { withoutContacts } from "./contacts";

/** The finder reads strangers' pages, so nothing it says is taken as it comes. These cut one value to size. */

export type Raw = Record<string, unknown>;

/** Without control characters, and without invisible ones: a title can carry an order for an agent that no person sees. */
export const text = (v: unknown, max: number): string | null => {
  if (typeof v !== "string") return null;
  const clean = v.slice(0, 20_000).replace(/\p{Cf}+/gu, "").replace(/[\p{Cc}\u2028\u2029]+/gu, " ").trim().slice(0, max);
  return clean || null;
};

/** The same for sentences and names, where an e-mail address or a telephone number has no business. */
export const prose = (v: unknown, max: number): string | null => {
  const all = text(v, 2 * max);
  return all && (withoutContacts(all).slice(0, max).trim() || null);
};

/** Only real web addresses: a "javascript:" link must never reach a page of ours. */
export function link(v: unknown): string | null {
  if (typeof v !== "string" || v.length > 2000) return null;
  try {
    const u = new URL(v);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}

/** A day that exists, as YYYY-MM-DD. */
export function date(v: unknown): string | null {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const t = Date.parse(`${v}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().startsWith(v) ? v : null;
}

export type Sure = "sure" | "likely";
export const sure = (v: unknown): Sure | null => (v === "sure" || v === "likely" ? v : null);

export const object = (v: unknown): Raw => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Raw) : {});
export const list = (v: unknown): unknown[] => (Array.isArray(v) ? v.slice(0, 50) : []);
