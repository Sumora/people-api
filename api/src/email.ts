import type { Env } from "./env";
import { bad } from "./http";
import { parse } from "tldts";
import { BIG_MAIL } from "./data/bigmail";
import { THROWAWAY } from "./data/throwaway";

const SHAPE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;

export interface Address {
  /** Where mail goes: as typed, in lower case. */
  mail: string;
  /** What makes a person one person. */
  norm: string;
}

export function addressOf(input: unknown): Address {
  if (typeof input !== "string") throw bad('"email" is missing.');
  const mail = input.trim().toLowerCase();
  if (mail.length > 254 || !SHAPE.test(mail)) throw bad("That does not look like an e-mail address.");
  const at = mail.lastIndexOf("@");
  let name = mail.slice(0, at).split("+")[0]!;
  let domain = mail.slice(at + 1);
  if (domain === "googlemail.com") domain = "gmail.com";
  if (domain === "gmail.com") name = name.replaceAll(".", "");
  if (!name) throw bad("That does not look like an e-mail address.");
  return { mail, norm: `${name}@${domain}` };
}

/** Also true for a subdomain of a listed domain. */
export function isThrowaway(norm: string): boolean {
  const parts = norm.slice(norm.lastIndexOf("@") + 1).split(".");
  for (let i = 0; i < parts.length - 1; i++) if (THROWAWAY.has(parts.slice(i).join("."))) return true;
  return false;
}

/** The domain behind an address, without subdomains; null for the big mail providers, where everybody has an address. */
export function ownDomain(norm: string): string | null {
  const host = norm.slice(norm.lastIndexOf("@") + 1);
  // Exactly as listed: x@anything.fastmail.com is free to make for whoever has x@fastmail.com.
  return BIG_MAIL.has(host) ? null : (parse(host).domain ?? host);
}

/** Sends one plain-text mail. Says true or false; never writes an address to the log. */
export async function sendMail(env: Env, mail: { to: string; subject: string; text: string; replyTo?: string }): Promise<boolean> {
  if (!env.RESEND_API_KEY) return false;
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({ from: env.MAIL_FROM, to: [mail.to], subject: mail.subject, text: mail.text, reply_to: mail.replyTo }),
      signal: AbortSignal.timeout(15_000),
    });
    await res.body?.cancel();
    if (!res.ok) console.error(`mail service answered ${res.status}`);
    return res.ok;
  } catch {
    console.error("mail service could not be reached");
    return false;
  }
}
