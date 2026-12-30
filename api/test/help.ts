import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env as testEnv } from "cloudflare:workers";
import { expect } from "vitest";
import type { Env } from "../src/env";
import worker from "../src/index";

export const env = testEnv as unknown as Env;
export const HOME = "https://api.test";

export interface FinderCall {
  website: string;
  company?: string;
  country?: string;
  search?: { provider: string; key: string };
  days?: number;
  pool: boolean;
  fresh?: boolean;
}
export type Path = "/find" | "/company" | "/signals" | "/buyers" | "/seller" | "/collect";

const usual = async (_: FinderCall, path: Path): Promise<unknown> => ({ "/find": ANN, "/company": ACME, "/signals": NEWS, "/buyers": BUYERS, "/seller": SELLER, "/collect": NO_WORK })[path];

/** What stands outside: the finder and the mail service. */
export const fakes = {
  mails: [] as { to: string[]; subject: string; text: string; from: string; reply_to?: string }[],
  asked: [] as FinderCall[],
  paths: [] as string[],
  secrets: [] as (string | null)[],
  other: [] as string[],
  checkouts: [] as { product_cart: { product_id: string; quantity: number }[]; metadata: { purchase_id: string }; customer?: { email: string }; return_url: string; feature_flags: object }[],
  /** Files and answers of other websites, for signing in: the address and what it says. */
  outside: new Map<string, (init?: RequestInit) => Response>(),
  finder: usual as (ask: FinderCall, path: Path) => Promise<unknown> | unknown,
  reset() {
    this.mails = [];
    this.asked = [];
    this.paths = [];
    this.secrets = [];
    this.other = [];
    this.checkouts = [];
    this.outside.clear();
    this.finder = usual;
  },
  fetch: async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input instanceof Request ? input.url : input);
    if (url === "https://api.resend.com/emails") {
      fakes.mails.push(JSON.parse(String(init?.body)));
      return Response.json({ id: "1" });
    }
    if (url.startsWith("http://finder.test/")) {
      const path = new URL(url).pathname as Path;
      fakes.paths.push(path);
      const ask = JSON.parse(String(init?.body)) as FinderCall;
      fakes.asked.push(ask);
      fakes.secrets.push(new Headers(init?.headers).get("x-internal"));
      const said = await fakes.finder(ask, path);
      return said instanceof Response ? said : Response.json({ website: ask.website, ...(said as object) });
    }
    if (url === "https://dodo.test/checkouts") {
      fakes.checkouts.push(JSON.parse(String(init?.body)));
      const id = `cks_${fakes.checkouts.length}`;
      return Response.json({ session_id: id, checkout_url: `https://checkout.dodopayments.com/session/${id}` });
    }
    if (fakes.outside.has(url)) return fakes.outside.get(url)!(init);
    fakes.other.push(url);
    throw new Error("nobody else should be asked");
  },
};

export const ANN = {
  company: "Acme",
  name: "Ann Lee",
  job: "Founder & CEO",
  level: "sure",
  source: "https://acme.com/about",
  sources: [{ url: "https://acme.com/about", title: "About us" }],
  doubt: "",
  why: "",
  searches: 1,
  cost_usd: 0.005,
  model_usd: 0.002,
  seconds: 2,
};
export const NOBODY = { ...ANN, name: "", job: "", level: "nobody", source: "", sources: [], why: "No page names anybody." };

const fact = (value: unknown, page = "about", sure = "sure") => ({ value, source: `https://acme.com/${page}`, sure });
export const ACME = {
  found: true,
  facts: { name: fact("Acme"), what: fact("Acme makes booking software for dentists."), country: fact("US", "contact"), founded: fact(2016), size: { ...fact("11-50", "about", "likely"), said: "a team of 25" }, email: fact("hello@acme.com", "contact") },
  links: { linkedin: "https://www.linkedin.com/company/acme-example" },
  why: "",
  searches: 1,
  cost_usd: 0.003,
  model_usd: 0.001,
  seconds: 2,
  trouble: "",
};
export const NO_FACTS = { ...ACME, found: false, facts: {}, links: {}, why: "No page could be read." };
export const signal = (more: object = {}) => ({ kind: "hiring", what: "Acme looks for five engineers.", why: "A growing team buys tools.", date: "2026-12-27", source: "https://acme.com/jobs", title: "Jobs", sure: "sure", ...more });
export const NEWS = { company: "Acme", days: 7, found: true, signals: [signal()], looked_at: ["its open jobs", "web search"], why: "", searches: 1, cost_usd: 0.008, model_usd: 0.003, seconds: 3, trouble: "" };
export const NO_NEWS = { ...NEWS, found: false, signals: [], why: "Nothing happened in these days." };

export const SELLING = { name: "Acme", needs: ["office staff", "customer service"], lands: ["US", "GB"] };
export const buyer = (more: object = {}) => ({ company: "Bright Smile", website: "brightsmile.com", what: "Bright Smile opened its third practice.", kind: "expansion", date: "2026-12-20", source: "https://news.example.com/bright-smile", title: "Third practice", why: "It needs one booking system for all of them.", sure: "sure", ...more });
export const BUYERS = {
  seller: { website: "acme.com", what: "Acme makes booking software for dentists.", buyers: "Dental practices" },
  days: 14,
  found: true,
  companies: [buyer(), buyer({ company: "Molar", website: "molar.com", kind: "funding", sure: "likely" })],
  looked_at: ["your website", "120 checked events of the last 14 days"],
  why: "",
  searches: 0,
  cost_usd: 0.004,
  model_usd: 0.004,
  seconds: 6,
  trouble: "",
  kept: { selling: SELLING, read_on: "2026-12-20", judged: { "brightsmile:expansion": [3, "It needs one booking system for all of them."] } },
  stories: [],
};
/** The first step of the same question: only the seller. */
export const SELLER = { ...BUYERS, found: false, companies: [], looked_at: ["your website"], cost_usd: 0.002, model_usd: 0.002, kept: { ...BUYERS.kept, judged: {} } };
export const NO_WORK = { stories: [], checked: [], searches: 0, cost_usd: 0, model_usd: 0, seconds: 1, trouble: "" };
export const NO_BUYERS = { ...BUYERS, found: false, companies: [], why: "Nobody with a reason that could be proved was found." };

export interface Said {
  status: number;
  headers: Headers;
  text: string;
  body: any;
}

export async function call(method: string, path: string, o: { body?: unknown; headers?: Record<string, string>; env?: Partial<Env>; wait?: boolean } = {}): Promise<Said> {
  const ctx = createExecutionContext();
  const body = o.body === undefined ? undefined : typeof o.body === "string" || o.body instanceof URLSearchParams ? o.body : JSON.stringify(o.body);
  const res = await worker.fetch(new Request(HOME + path, { method, headers: { "cf-connecting-ip": "203.0.113.7", ...o.headers }, body, redirect: "manual" }), { ...env, ...o.env }, ctx);
  const text = await res.text();
  if (o.wait !== false) await waitOnExecutionContext(ctx);
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, headers: res.headers, text, body: json };
}

export const web = { origin: HOME };
export const bearer = (key: string) => ({ authorization: `Bearer ${key}` });
export const lastCode = () => fakes.mails.at(-1)!.text.match(/\b\d{6}\b/)![0];

/** A server that sells: with keys and real products. */
export const SHOP = {
  DODO_API_KEY: "dodo_key",
  DODO_WEBHOOK_KEY: "whsec_c2VjcmV0LXNlY3JldC1zZWNyZXQ=",
  DODO_URL: "https://dodo.test",
  PACKS: [
    { id: "10", usd: 10, credit_usd: 10, product: "pdt_10" },
    { id: "100", usd: 100, credit_usd: 108, search_share: 0.9, product: "pdt_100" },
  ],
};

let next = 0;
/** Another network address for each call, so that limits do not get in the way of other tests. */
export const elsewhere = () => ({ "cf-connecting-ip": `198.51.${(next >> 8) & 255}.${next++ & 255}` });

export async function join(email = `person${next}@example.org`, o: { env?: Partial<Env>; headers?: Record<string, string> } = {}) {
  const headers = { ...elsewhere(), ...o.headers };
  const first = await call("POST", "/v1/signup", { body: { email }, headers, env: o.env });
  expect(first.status).toBe(202);
  const done = await call("POST", "/v1/signup/verify", { body: { email, code: lastCode() }, headers, env: o.env });
  expect(done.status).toBe(200);
  const cookie = done.headers.get("set-cookie")?.split(";")[0] ?? "";
  return { key: done.body.api_key as string, cookie, ...(done.body as { credit_usd: number; new_account: boolean }), email };
}
export const joinWeb = (email?: string) => join(email, { headers: web });

export const ask = (key: string, website = "acme.com", o: Parameters<typeof call>[2] = {}) =>
  askFor("who", key, website, o);
export const askFor = (kind: "who" | "company" | "signals" | "buyers", key: string, website = "acme.com", o: Parameters<typeof call>[2] = {}) =>
  call("GET", `/v1/${kind}?website=${website}`, { ...o, headers: { ...bearer(key), ...o.headers } });

/** The one rule about money: the balance is the sum of the ledger, and never below zero. */
export async function booksAreRight(): Promise<void> {
  const { results } = await env.DB.prepare("SELECT a.balance_micro AS b, COALESCE((SELECT SUM(delta_micro) FROM ledger WHERE account_id = a.id), 0) AS l FROM accounts a").all<{ b: number; l: number }>();
  for (const r of results) {
    expect(r.b).toBe(r.l);
    expect(r.b).toBeGreaterThanOrEqual(0);
  }
}
export const count = async (sql: string): Promise<number> => (await env.DB.prepare(sql).first<number>("n"))!;
export const setCredit = async (micro: number) => {
  await env.DB.batch([env.DB.prepare("UPDATE ledger SET delta_micro = ?1 WHERE kind = 'credit'").bind(micro), env.DB.prepare("UPDATE accounts SET balance_micro = ?1").bind(micro)]);
};
