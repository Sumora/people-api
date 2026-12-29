import { DAY } from "../env";
import { bad } from "../http";
import { mentionedIn, unlessMentioned } from "../leftout";
import { date, link, list, object, prose, sure, type Sure } from "../tidy";
import type { Kind } from "./kind";

export const SIGNAL_KINDS = ["hiring", "funding", "launch", "expansion", "leadership", "partnership", "customer", "acquisition", "award", "trouble", "other"];
export const DAYS = { least: 1, usual: 7, most: 30 };
export const MOST_SIGNALS = 10;

export interface Signal {
  kind: string;
  what: string;
  why: string | null;
  date: string;
  source: string;
  title: string;
  sure: Sure;
}

export interface Signals {
  signals: Signal[];
  looked_at: string[];
  why: string | null;
  /** Its own news did not come in time. */
  late?: true;
}

export function daysOf(v: unknown, days = DAYS): number {
  if (v === undefined || v === null || v === "") return days.usual;
  const n = typeof v === "string" && /^\d{1,3}$/.test(v) ? Number(v) : v;
  if (typeof n !== "number" || !Number.isInteger(n) || n < days.least || n > days.most) throw bad(`"days" has to be a whole number from ${days.least} to ${days.most}.`);
  return n;
}

/** Without a sentence, a day or a page that says so, it is no signal. */
function signalOf(v: unknown): Signal | null {
  const s = object(v);
  const what = prose(s.what, 300);
  const day = date(s.date);
  const source = link(s.source);
  const how = sure(s.sure);
  if (!what || !day || !source || !how) return null;
  return { kind: SIGNAL_KINDS.includes(s.kind as string) ? (s.kind as string) : "other", what, why: prose(s.why, 300), date: day, source, title: prose(s.title, 200) ?? "", sure: how };
}

/** What happened at this company in the last days? */
export const signals: Kind<Signals> = {
  name: "signals",
  path: "/signals",
  price: "PRICE_SIGNALS_MICRO",
  worstMicro: 20_000,
  keepFound: DAY / 2,
  // Whoever asks again after a slow moment is answered anew.
  keepNothing: (a) => (a.late ? DAY / 96 : DAY / 2),

  fields: (input) => ({ days: daysOf(input.days) }),

  tidy(b) {
    if (typeof b.found !== "boolean") return null;
    const kept = list(b.signals).map(signalOf).filter((s) => s !== null).slice(0, MOST_SIGNALS);
    const lookedAt = list(b.looked_at).map((l) => prose(l, 100)).filter((l) => l !== null).slice(0, 10);
    return { signals: kept, looked_at: lookedAt, why: prose(b.why, 500) ?? (kept.length ? null : "Nothing with a date and a proof was found in these days."), ...(b.late === true && { late: true as const }) };
  },

  found: (a) => a.signals.length > 0,
  why: (a) => a.why,

  async withoutLeftOut(blocks, a) {
    const kept: Signal[] = [];
    for (const s of a.signals) if (!(await mentionedIn(blocks, [s.what, s.why, s.title, s.source]))) kept.push(s);
    return { signals: kept, looked_at: a.looked_at, why: a.signals.length && !kept.length ? "left_out" : await unlessMentioned(blocks, a.why), ...(a.late && { late: a.late }) };
  },

  say: (a, fields) => ({ signals: a.signals, days: fields.days, looked_at: a.looked_at }),
};
