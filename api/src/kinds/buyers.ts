import { DAY } from "../env";
import { eventsFor, keepSeller, keepStories, neverNamed, sellerOf } from "../events";
import { resultOf, sayTo, type Said } from "../finder";
import { mentionedIn, unlessMentioned } from "../leftout";
import { date, link, list, object, prose, sure, type Sure } from "../tidy";
import { websiteOf } from "../website";
import type { Kind } from "./kind";
import { daysOf } from "./signals";

export const REASON_KINDS = ["funding", "launch", "expansion", "leadership", "partnership", "customer", "acquisition", "approval", "hiring", "rebrand", "other"];
export const BUYER_DAYS = { least: 1, usual: 14, most: 30 };
export const MOST_BUYERS = 10;

export interface Buyer {
  company: string;
  website: string;
  what: string;
  kind: string;
  date: string;
  source: string;
  title: string;
  why: string;
  sure: Sure;
}

export interface Buyers {
  seller: { website: string; what: string | null; buyers: string | null };
  companies: Buyer[];
  looked_at: string[];
  why: string | null;
}

function siteOf(v: unknown): string | null {
  try {
    return websiteOf(v);
  } catch {
    return null;
  }
}

/** Without a website, an event with its day, a page that says so and a reason, it is nobody to write to. */
function buyerOf(v: unknown, seller: string): Buyer | null {
  const c = object(v);
  const company = prose(c.company, 200);
  const website = siteOf(c.website);
  const what = prose(c.what, 300);
  const day = date(c.date);
  const source = link(c.source);
  const why = prose(c.why, 300);
  const how = sure(c.sure);
  if (!company || !website || website === seller || !what || !day || !source || !why || !how) return null;
  return { company, website, what, kind: REASON_KINDS.includes(c.kind as string) ? (c.kind as string) : "other", date: day, source, title: prose(c.title, 200) ?? "", why, sure: how };
}

/** Who has a fresh reason to buy from the owner of this website? */
export const buyers: Kind<Buyers> = {
  name: "buyers",
  path: "/buyers",
  price: "PRICE_BUYERS_MICRO",
  usualPrice: "5000",
  // Nearly all of them take no search at all. A narrow trade takes up to six of its own.
  worstMicro: 36_000,
  modelWorstMicro: 12_000,
  most: MOST_BUYERS,
  keepFound: DAY / 2,
  keepNothing: DAY / 2,

  fields: (input) => ({ days: daysOf(input.days, BUYER_DAYS) }),

  /** First the seller, which is known for 30 days, or for one where a fresh answer is wanted; then the events that could fit it; and then the finder chooses among them. */
  async ask(env, kind, ask, fresh) {
    const { website } = ask;
    let kept = await sellerOf(env, website, fresh ? DAY : undefined);
    let isNew = kept === null;
    let first: Said | null = null;
    if (!kept) {
      first = await sayTo(env, "/seller", JSON.stringify({ website, pool: ask.pool, search: ask.search, ...(fresh && { fresh: true }) }));
      kept = first?.status === 200 ? object(first.body.kept) : null;
      // A website that is shut today, but was read before.
      if (fresh && first?.status === 200 && !kept?.selling && (kept = await sellerOf(env, website))) isNew = false;
      // It is no website, or the finder had trouble with it.
      if (!first || first.status !== 200 || !kept?.selling) return resultOf(kind, website, first);
    }
    const events = await eventsFor(env, object(kept!.selling), Number(ask.days));
    const { website: _, ...more } = ask;
    // The events are JSON already.
    const body = `${JSON.stringify({ website, ...more, kept }).slice(0, -1)},"events":[${events.join(",")}]}`;
    const said = await sayTo(env, kind.path, body);
    const result = resultOf(kind, website, said);
    if (first && result.bill.cost !== null) result.bill = { cost: result.bill.cost + (first.bill.cost ?? 0), model: (result.bill.model ?? 0) + (first.bill.model ?? 0), searches: result.bill.searches + first.bill.searches };
    if (result.kind !== "answer" || !said) return result;
    await keepSeller(env, website, said.body.kept, isNew);
    await keepStories(env, said.body.stories, true);
    const never = await neverNamed(env, result.answer.companies.map((c) => c.website));
    if (never.size) result.answer.companies = result.answer.companies.filter((c) => !never.has(c.website));
    return result;
  },

  tidy(b, website) {
    if (typeof b.found !== "boolean") return null;
    const kept = new Map<string, Buyer>();
    for (const c of list(b.companies).map((one) => buyerOf(one, website))) if (c && !kept.has(c.website) && kept.size < MOST_BUYERS) kept.set(c.website, c);
    const seller = object(b.seller);
    const lookedAt = list(b.looked_at).map((l) => prose(l, 100)).filter((l) => l !== null).slice(0, 10);
    return {
      seller: { website, what: prose(seller.what, 300), buyers: prose(seller.buyers, 300) },
      companies: [...kept.values()],
      looked_at: lookedAt,
      why: prose(b.why, 500) ?? (kept.size ? null : "No company with a reason that can be proved was found in these days."),
    };
  },

  found: (a) => a.companies.length > 0,
  count: (a) => a.companies.length,
  why: (a) => a.why,
  speaksOf: (a) => a.companies.map((c) => c.website),

  async withoutLeftOut(blocks, a) {
    // Somebody is left out for one website: their company's. The seller's is the one of the whole answer.
    const own = blocks.website !== a.seller.website;
    const kept: Buyer[] = [];
    for (const c of a.companies) if ((own && c.website !== blocks.website) || !(await mentionedIn(blocks, [c.company, c.what, c.why, c.title, c.source]))) kept.push(c);
    const seller = { ...a.seller, what: await unlessMentioned(blocks, a.seller.what), buyers: await unlessMentioned(blocks, a.seller.buyers) };
    return { seller, companies: kept, looked_at: a.looked_at, why: a.companies.length && !kept.length ? "left_out" : await unlessMentioned(blocks, a.why) };
  },

  say: (a, fields) => ({ seller: a.seller, companies: a.companies, days: fields.days, looked_at: a.looked_at }),
};
