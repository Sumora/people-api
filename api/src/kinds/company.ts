import { DAY } from "../env";
import { mentionedIn, unlessMentioned } from "../leftout";
import { isGeneralMail } from "../contacts";
import { link, object, prose, sure, text, type Raw, type Sure } from "../tidy";
import type { Fields, Kind } from "./kind";
import { countryOf } from "./who";

export interface Fact {
  value: string | number;
  source: string;
  sure: Sure;
  /** Only with size: the words on the page. */
  said?: string;
}

export interface Company {
  facts: Partial<Record<FactName, Fact>>;
  links: Record<string, string>;
  why: string | null;
}

export const SIZES = ["1-10", "11-50", "51-200", "201-500", "501-1000", "1001-5000", "5001+"];

const upTo = (max: number) => (v: unknown) => prose(v, max);
const only = (max: number, shape: RegExp) => (v: unknown) => {
  const t = text(v, max);
  return t && shape.test(t) ? t : null;
};

/** Every fact there is, in the order they are shown, and what its value has to look like. */
const FACTS = {
  name: upTo(200),
  legal_name: upTo(200),
  what: upTo(200),
  industry: upTo(100),
  customers: upTo(200),
  address: upTo(300),
  town: upTo(100),
  country: only(2, /^[A-Z]{2}$/),
  founded: (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 1000 && v <= new Date().getUTCFullYear() ? v : null),
  size: (v: unknown) => (SIZES.includes(v as string) ? (v as string) : null),
  /** Never a person's. */
  email: (v: unknown, website: string) => {
    const mail = only(254, /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/)(v);
    return mail && isGeneralMail(mail, website) ? mail : null;
  },
  phone: only(60, /\d.*\d.*\d/),
  // A register number is as long as a telephone number.
  register: (v: unknown) => text(v, 200),
} satisfies Record<string, (v: unknown, website: string) => string | number | null>;

export type FactName = keyof typeof FACTS;
export const FACT_NAMES = Object.keys(FACTS) as FactName[];

/** A fact without the page that says so is no fact here. */
function factOf(name: FactName, v: unknown, website: string): Fact | null {
  const f = object(v);
  const value = FACTS[name](f.value, website);
  const source = link(f.source);
  const how = sure(f.sure);
  if (value === null || !source || !how) return null;
  const said = name === "size" ? prose(f.said, 200) : null;
  return { value, source, sure: how, ...(said && { said }) };
}

const NOTHING = "No page proves anything about this company.";
const NAME_ONLY = "No page proves more than the name.";

/** What are the facts about this company? */
export const company: Kind<Company> = {
  name: "company",
  path: "/company",
  price: "PRICE_COMPANY_MICRO",
  worstMicro: 10_000,
  keepFound: 30 * DAY,
  keepNothing: 3 * DAY,

  fields(input) {
    const country = countryOf(input.country);
    const fields: Fields = {};
    if (country) fields.country = country;
    return fields;
  },

  tidy(b, website) {
    if (typeof b.found !== "boolean") return null;
    const given = object(b.facts);
    const facts: Company["facts"] = {};
    for (const name of FACT_NAMES) {
      const f = factOf(name, given[name], website);
      if (f) facts[name] = f;
    }
    const links: Raw = {};
    for (const [name, v] of Object.entries(object(b.links)).slice(0, 20)) {
      const url = link(v);
      if (url && /^[a-z]{1,20}$/.test(name)) links[name] = url;
    }
    const a = { facts, links: links as Company["links"], why: prose(b.why, 500) };
    return company.found(a) ? a : { ...a, why: a.why ?? (facts.name ? NAME_ONLY : NOTHING) };
  },

  /** The name and the links alone are not worth money: whoever asks has the website already. */
  found: (a) => FACT_NAMES.some((n) => n !== "name" && a.facts[n]),
  why: (a) => a.why,

  /** A firm can carry the name of a person, in its legal name or its address. Such a fact goes. */
  async withoutLeftOut(blocks, a) {
    const facts: Company["facts"] = {};
    for (const name of FACT_NAMES) {
      const f = a.facts[name];
      if (f && !(await mentionedIn(blocks, [String(f.value), f.source, f.said]))) facts[name] = f;
    }
    const links: Company["links"] = {};
    for (const [name, url] of Object.entries(a.links)) if (!(await mentionedIn(blocks, [url]))) links[name] = url;
    const left = { facts, links, why: await unlessMentioned(blocks, a.why) };
    return company.found(a) && !company.found(left) ? { ...left, why: "left_out" } : left;
  },

  say: (a) => ({ facts: a.facts, links: a.links }),
};
