import { parse } from "tldts";
import { ApiError } from "./http";

const no = () => new ApiError(400, "not_a_website", "That is not a public website. Send something like acme.com.");

/**
 * "https://www.Acme.com/about?x=1" -> "acme.com". We only cut text here and never open the address.
 * Shop and page builders count as endings too: acme.myshopify.com stays as it is.
 */
export function websiteOf(input: unknown): string {
  if (typeof input !== "string") throw no();
  const text = input.trim();
  if (!text || text.length > 500 || /[\s\p{Cc}@\\]/u.test(text)) throw no();
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    throw no();
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw no();
  const host = url.hostname.replace(/\.$/, "");
  const p = parse(host, { allowPrivateDomains: true });
  if (p.isIp || (!p.isIcann && !p.isPrivate)) throw no();
  // github.io itself is an ending, but it is somebody's website as well.
  const domain = p.domain ?? (p.isPrivate ? parse(host).domain : null);
  if (!domain) throw no();
  return domain;
}
