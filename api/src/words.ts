import { RULES, cents, usd, usdToMicro, whole, type Env } from "./env";
import { KINDS, priceOf, type KindName } from "./kinds";
import { packs, shopIsOpen } from "./shop";

/** What pages, files for models and the MCP server say about the four questions, so that they all say the same. */
export const PRODUCT = "Sumora Free API";

export interface Words {
  api: string;
  /** For a button. */
  short: string;
  /** On the choice above the box. */
  tab: string;
  tool: string;
  asks: string;
  /** The same as a sentence that a website ends. */
  sentence: string;
  gives: string;
  /** The same in a few words. */
  brief: string;
  /** What the price is for, after "half a cent". */
  paid: string;
  /** Whose website it is, for tools and forms. */
  whose: string;
  /** "2 cents for ..." */
  unit: string;
  units: string;
}

export const WORDS: Record<KindName, Words> = {
  who: {
    api: "People API",
    short: "People",
    tab: "Who runs it",
    tool: "find_person",
    asks: "Who runs this company?",
    sentence: "Who runs",
    gives: "The name of the person in charge and their job.",
    brief: "The name, the job and the page that proves it.",
    paid: "when somebody is named",
    whose: "the company's website",
    unit: "a name",
    units: "names",
  },
  company: {
    api: "Company API",
    short: "Company",
    tab: "What it does",
    tool: "find_company",
    asks: "What kind of company is this?",
    sentence: "What is",
    gives: "What it does, whom it sells to, where it is, its size, its founding year, and its general e-mail address and phone number.",
    brief: "What it does, whom it sells to, where it is and how big.",
    paid: "when at least one fact is proved, beside the name and the links",
    whose: "the company's website",
    unit: "the facts about a company",
    units: "companies",
  },
  signals: {
    api: "Signals API",
    short: "Signals",
    tab: "What’s new",
    tool: "find_signals",
    asks: "What happened there lately?",
    sentence: "What's new at",
    gives: "New jobs, funding, launches, new offices, new leaders and more from the last days, each with its date and why it matters.",
    brief: "New jobs, funding, launches and offices, each with its date.",
    paid: "when at least one event is proved",
    whose: "the company's website",
    unit: "the news of a company",
    units: "news checks",
  },
  buyers: {
    api: "Buyers API",
    short: "Buyers",
    tab: "Who could buy",
    tool: "find_buyers",
    asks: "Who has a reason to buy from you now?",
    sentence: "Who could buy from",
    gives: "Up to ten companies that may need what you sell, because something happened there lately, each with the day, the reason and the page that says so. The texts name no person, but a link can contain a name.",
    brief: "Companies that may need what you sell now, each with the reason and the day.",
    paid: "for each company that is named",
    whose: "your own website, or the one of the company that sells",
    unit: "each company that is named",
    units: "companies that could buy",
  },
};
export const NAMES = Object.keys(WORDS) as KindName[];

/** Said wherever companies are named that could buy. ask.js says the same. */
export const READ_FIRST = "New. The reason is our conclusion, so read the page before you write.";

/** Said on every page that says what this does not do. */
export const NETWORKS = "We do not open LinkedIn, Facebook, Instagram, X or Reddit. A web search can show a line from them, and then we link to it.";

const forEach = <T>(make: (name: KindName) => T) => Object.fromEntries(NAMES.map((n) => [n, make(n)])) as Record<KindName, T>;

/** About how many names one account can ask for in a day on free credit. */
export const freeNames = (env: Env): number => Math.max(1, Math.round(usdToMicro(env.ACCOUNT_POOL_USD_PER_DAY, "ACCOUNT_POOL_USD_PER_DAY") / RULES.usualNameMicro));

/** Numbers come from the vars, so no page can show an old one. */
export function numbers(env: Env) {
  const credit = whole(env.CREDIT_MICRO, "CREDIT_MICRO");
  const howMany = (micro: number, n: KindName) => Math.floor(micro / Math.max(1, priceOf(env, KINDS[n]))).toLocaleString("en-US");
  const onePrice = NAMES.every((n) => priceOf(env, KINDS[n]) === priceOf(env, KINDS.who));
  /** What some credit buys: "200 answers", or "50 names or 100 companies" where the prices differ. */
  const enough = (micro: number) => (onePrice ? `${howMany(micro, "who")} answers` : `${howMany(micro, "who")} names or ${howMany(micro, "company")} companies`);
  return {
    onePrice,
    /** What the credit of an account is counted in. */
    counted: onePrice ? "Answers left" : "Names left",
    left: (usdLeft: number) => howMany(Math.round(usdLeft * 1e6), "who"),
    price: forEach((n) => cents(priceOf(env, KINDS[n]))),
    priceUsd: forEach((n) => usd(priceOf(env, KINDS[n]))),
    ownPrice: cents(whole(env.OWN_KEY_PRICE_MICRO, "OWN_KEY_PRICE_MICRO")),
    credit: `$${usd(credit)}`,
    creditUsd: usd(credit),
    enough: enough(credit),
    misses: whole(env.FREE_MISSES_PER_DAY, "FREE_MISSES_PER_DAY"),
    ownMisses: whole(env.OWN_KEY_MISSES_PER_DAY, "OWN_KEY_MISSES_PER_DAY"),
    freeNames: freeNames(env),
    /** Empty when nothing is for sale. */
    packs: (shopIsOpen(env) ? packs(env) : []).map((p) => ({
      id: p.id,
      pay: `$${p.usd}`,
      get: `$${p.credit_usd}`,
      extra: p.credit_usd > p.usd ? `$${Math.round((p.credit_usd - p.usd) * 100) / 100}` : null,
      enough: enough(p.credit_usd * 1e6),
    })),
  };
}

// ── One example for each question. Company and people are made up. ───────────────────────────────

const proof = (value: string | number, page: string, sure = "sure") => ({ value, source: `https://acme.com/${page}`, sure });
const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);

const SAID: Record<KindName, () => Record<string, unknown>> = {
  who: () => ({
    found: true,
    name: "Ann Lee",
    job: "Founder & CEO",
    sure: "sure",
    source: "https://acme.com/about",
    sources: [{ url: "https://acme.com/about", title: "About us" }],
    note: null,
  }),
  company: () => ({
    found: true,
    facts: {
      name: proof("Acme", "about"),
      what: proof("Acme makes booking software for dentists.", ""),
      customers: proof("Dental practices", "customers"),
      town: proof("Austin", "contact"),
      country: proof("US", "contact"),
      founded: proof(2016, "about"),
      size: { ...proof("11-50", "about", "likely"), said: "a team of 25" },
      email: proof("hello@acme.com", "contact"),
    },
    links: { linkedin: "https://www.linkedin.com/company/acme-example" },
  }),
  signals: () => ({
    found: true,
    signals: [
      {
        kind: "expansion",
        what: "Acme opened a second office, in Denver.",
        why: "A new office needs equipment, services and people.",
        date: day(2),
        source: "https://acme.com/news/denver",
        title: "Hello, Denver",
        sure: "sure",
      },
    ],
    days: 7,
    looked_at: ["its news page", "its open jobs", "web search"],
  }),
  buyers: () => ({
    found: true,
    seller: { website: "acme.com", what: "Acme makes booking software for dentists.", buyers: "Dental practices" },
    companies: [
      {
        company: "Bright Smile",
        website: "brightsmile.example",
        what: "Bright Smile opened its third practice, in Denver.",
        kind: "expansion",
        date: day(4),
        source: "https://brightsmile.example/news/denver",
        title: "Hello, Denver",
        why: "It may need one booking system for all three practices.",
        sure: "sure",
      },
    ],
    days: 14,
    looked_at: ["your website", "940 checked events of the last 14 days"],
  }),
};

export function example(env: Env, name: KindName): Record<string, unknown> {
  const n = numbers(env);
  const left = Math.round((n.creditUsd - n.priceUsd[name]) * 1e6) / 1e6;
  return { ...SAID[name](), why: null, website: "acme.com", charged_usd: n.priceUsd[name], credit_left_usd: left, cached: false, request_id: "req_example", seconds: 6.2 };
}

/** JSON for people: what fits into one line stays in one line. */
export function readable(v: unknown, indent = ""): string {
  const flat = JSON.stringify(v, null, 1)?.replace(/\n\s*/g, " ") ?? "null";
  if (typeof v !== "object" || v === null || (indent && flat.length + indent.length < 92)) return flat;
  const inner = `${indent}  `;
  const lines = Array.isArray(v) ? v.map((x) => inner + readable(x, inner)) : Object.entries(v).map(([k, x]) => `${inner}${JSON.stringify(k)}: ${readable(x, inner)}`);
  const [open, close] = Array.isArray(v) ? "[]" : "{}";
  return `${open}\n${lines.join(",\n")}\n${indent}${close}`;
}
