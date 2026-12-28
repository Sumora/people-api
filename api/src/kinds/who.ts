import { DAY } from "../env";
import { bad, line } from "../http";
import { isBlocked, mentions, unlessMentioned } from "../leftout";
import { link, list, object, prose } from "../tidy";
import type { Kind } from "./kind";

export interface Who {
  name: string | null;
  job: string | null;
  level: "sure" | "likely" | "nobody";
  source: string | null;
  sources: { url: string; title: string }[];
  doubt: string | null;
  why: string | null;
}

export function countryOf(value: unknown): string | null {
  const country = line(value, "country", 2)?.toUpperCase() ?? null;
  if (country && !/^[A-Z]{2}$/.test(country)) throw bad('"country" has to be two letters, like DE or US.');
  return country;
}

/** Who runs this company? */
export const who: Kind<Who> = {
  name: "who",
  path: "/find",
  price: "PRICE_WHO_MICRO",
  worstMicro: 20_000,
  keepFound: 30 * DAY,
  keepNothing: 3 * DAY,

  fields(input) {
    const country = countryOf(input.country);
    const company = line(input.company, "company", 200);
    return { ...(company && { company }), ...(country && { country }) };
  },

  tidy(b) {
    const level = b.level;
    if (level !== "sure" && level !== "likely" && level !== "nobody") return null;
    const name = prose(b.name, 200);
    if (level === "nobody") return { name: null, job: null, level, source: null, sources: [], doubt: null, why: prose(b.why, 500) };
    if (!name) return null;
    const sources: Who["sources"] = [];
    for (const s of list(b.sources).slice(0, 10).map(object)) {
      const url = link(s.url);
      if (url) sources.push({ url, title: prose(s.title, 200) ?? "" });
    }
    return { name, job: prose(b.job, 200), level, source: link(b.source), sources, doubt: prose(b.doubt, 500), why: prose(b.why, 500) };
  },

  found: (a) => a.name !== null,
  why: (a) => a.why,

  /** A person who is left out is nobody; and other people's answers do not speak of them either. */
  async withoutLeftOut(blocks, a) {
    if (await isBlocked(blocks, a.name)) return { name: null, job: null, level: "nobody", source: null, sources: [], doubt: null, why: "left_out" };
    const sources: Who["sources"] = [];
    for (const s of a.sources) if (!(await mentions(blocks, s.url)) && !(await mentions(blocks, s.title))) sources.push(s);
    const clean = (t: string | null) => unlessMentioned(blocks, t);
    return { ...a, job: await clean(a.job), source: await clean(a.source), sources, doubt: await clean(a.doubt), why: await clean(a.why) };
  },

  say: (a) => ({ name: a.name, job: a.job, sure: a.level === "nobody" ? null : a.level, source: a.source, sources: a.sources, note: a.doubt }),
};
