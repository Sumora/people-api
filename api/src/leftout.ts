import { DAY, RULES, secret, type Ctx, type Env } from "./env";
import { randomText, salted } from "./crypto";
import { dropEvents } from "./events";
import { addressOf, sendMail } from "./email";
import { bad, line, slowDown } from "./http";
import { giveBack, networkWants, take, takeAll } from "./limits";
import { websiteOf } from "./website";

const HELP = "support@trysumora.com";

/**
 * People who asked to be left out. We keep no names, only salted hashes of website + name, so the
 * name has to be folded the same way every time: no accents, no titles, no initials, any order.
 * "Dr. Ánn B. Lee", "LEE Ann" and "Ann Lee" are one person.
 */
const TITLES = new Set("mr mrs ms miss mx dr prof professor sir dame herr frau jr sr phd mba md dipl ing mag".split(" "));

export function nameParts(name: string): string[] {
  const flat = name
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/ß/g, "ss").replace(/ø/g, "o").replace(/ł/g, "l").replace(/đ/g, "d").replace(/æ/g, "a").replace(/œ/g, "o").replace(/ı/g, "i")
    .replace(/([aou])e/g, "$1") // Müller and Mueller
    .replace(/['’`´.]/g, "");
  const all = flat.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const kept = all.filter((p) => !TITLES.has(p) && !/^[a-z]$/.test(p));
  return kept.length ? kept : all;
}

const pairsWithFirst = (parts: string[]): string[] => parts.slice(1).map((p) => [parts[0]!, p].sort().join(" "));

/** "annlee" and "leeann", as in annlee@acme.com and /in/annlee. Folded once more, because a new "ae" can come up between the parts. */
const joined = (parts: string[]): string[] => parts.slice(1).flatMap((p) => [parts[0]! + p, p + parts[0]!]).concat(parts.join("")).flatMap(nameParts);

/** What is stored: the first part with each other part, so a middle or second family name does not matter. */
const keysToBlock = (parts: string[]): string[] => (parts.length > 1 ? [...pairsWithFirst(parts), ...joined(parts)] : parts);
/** What an answer is looked up by. Single parts too, for somebody who gave one name only. */
const keysToCheck = (parts: string[]): string[] => [...pairsWithFirst(parts), ...parts];

const siteHash = (salt: string, website: string) => salted(salt, "left out site", website);
const nameHash = (salt: string, website: string, key: string) => salted(salt, "left out name", `${website}\n${key}`);

export interface Blocks {
  website: string;
  salt: string;
  hashes: ReadonlySet<string>;
}

/** The statement that looks them up, for a batch, and what makes `Blocks` of its lines. */
export async function blocksSql(env: Env, website: string): Promise<{ sql: D1PreparedStatement; read: (lines: unknown[]) => Blocks }> {
  const salt = secret(env, "HASH_SALT");
  return {
    sql: env.DB.prepare("SELECT name_hash FROM left_out WHERE site_hash = ?1").bind(await siteHash(salt, website)),
    read: (lines) => ({ website, salt, hashes: new Set((lines as { name_hash: string }[]).map((r) => r.name_hash)) }),
  };
}

export async function blocksFor(env: Env, website: string): Promise<Blocks> {
  const { sql, read } = await blocksSql(env, website);
  return read((await sql.all()).results);
}

async function hit(b: Blocks, keys: Iterable<string>): Promise<boolean> {
  for (const key of new Set(keys)) if (b.hashes.has(await nameHash(b.salt, b.website, key))) return true;
  return false;
}

export async function isBlocked(b: Blocks, name: string | null): Promise<boolean> {
  return b.hashes.size > 0 && name !== null && hit(b, keysToCheck(nameParts(name)));
}

/**
 * Of an address only what stands behind the website's name. Otherwise a name like "Acme Com" would
 * be in every address of acme.com, and take out everything.
 */
const withoutHost = (text: string): string => text.replace(/\bhttps?:\/\/[^\s\/?#]+/giu, " ").replace(/@[\p{L}\p{N}.-]+/gu, " ");

/** Does a sentence or an address speak of a person who is left out ("Ann Lee's firm", "/team/ann.lee")? */
export async function mentions(b: Blocks, text: string | null): Promise<boolean> {
  if (!b.hashes.size || !text) return false;
  const plain = decodeURIComponentSafe(withoutHost(text)).replace(/['’`´]s\b/giu, " ");
  const keys = new Set<string>();
  // Dots are read both ways: "J.R. Lee" is one name, and "ann.lee" are two parts of one.
  for (const way of new Set([plain, plain.replaceAll(".", " ")])) {
    const parts = nameParts(way).slice(0, 200);
    for (let i = 0; i < parts.length; i++) {
      keys.add(parts[i]!);
      for (const gap of [1, 2]) if (parts[i + gap]) keys.add([parts[i]!, parts[i + gap]!].sort().join(" "));
    }
  }
  return hit(b, keys);
}

export async function mentionedIn(b: Blocks, texts: (string | null | undefined)[]): Promise<boolean> {
  for (const t of texts) if (await mentions(b, t ?? null)) return true;
  return false;
}

export const unlessMentioned = async (b: Blocks, text: string | null): Promise<string | null> => ((await mentions(b, text)) ? null : text);

function decodeURIComponentSafe(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

export interface Removal {
  website: string;
}

const ONE_WORD_NAMES = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]/u;
/** Words that make no name of a person, alone or beside the name of the company. */
const NO_NAMES = new Set("inc incorporated llc ltd limited gmbh ag kg ug ohg sa sas sarl srl spa bv nv ab oy aps plc co corp corporation company group holding holdings team the and for of in on at to by with from is are its our we http https www".split(" "));

/** Is this the name of the company and not of a person? Then it would take out everything about it. */
function isTheCompany(parts: string[], website: string): boolean {
  const labels = website.toLowerCase().split(".");
  let own = nameParts(labels[0]!.replaceAll("-", " ")).join("");
  return [...parts]
    .sort((a, b) => b.length - a.length)
    .every((p) => {
      if (NO_NAMES.has(p) || labels.includes(p)) return true;
      // Two letters are in many words by chance, so they count only at the edge of what is left.
      const edge = new RegExp(`(?:^| )${p}|${p}(?: |$)`);
      if (p.length > 2 ? !own.includes(p) : !edge.test(own)) return false;
      own = own.replace(p.length > 2 ? p : edge, " ");
      return true;
    });
}

/** Blocks at once, without proof. A counter-check is up to the people who run this. */
export async function leaveOut(c: Ctx, input: Record<string, unknown>): Promise<Removal> {
  const website = websiteOf(input.website);
  const name = line(input.name, "name", 200, true);
  const { mail } = addressOf(input.email);
  const note = line(input.note, "note", 1000);
  const parts = nameParts(name);
  if (!parts.length || parts.length > 12) throw bad('"name" has to be the name of one person.');
  if (parts.length < 2 && !(ONE_WORD_NAMES.test(name) && [...parts[0]!].length > 1)) {
    throw bad(`Please give a first and a last name. One word alone would take out other people and things as well. Is it really your whole name? Write to ${HELP}, we do it by hand.`);
  }
  if (isTheCompany(parts, website)) throw bad(`This looks like the name of the company, and would take out everything about it. Is it your own name? Write to ${HELP}, we do it by hand.`);

  const { full } = await takeAll(c.env, await networkWants(c, "remove", RULES.removalsPerNetworkAndDay, RULES.removalsPerWideNetwork), DAY);
  if (full) throw slowDown(`Too many requests from your network today. Write to ${HELP} instead, we do it by hand.`, full.resetIn);

  const salt = secret(c.env, "HASH_SALT");
  const id = randomText(12);
  const site = await siteHash(salt, website);
  const now = Date.now();
  const hashes = await Promise.all([...new Set(keysToBlock(parts))].map((k) => nameHash(salt, website, k)));
  await c.env.DB.batch(
    hashes.map((h) => c.env.DB.prepare("INSERT INTO left_out (site_hash, name_hash, removal_id, created_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT DO NOTHING").bind(site, h, id, now)),
  );
  // Copies of the answer that hold this name go at once as well.
  await dropCopies(c.env, website);
  await dropEvents(c.env, website);

  c.exec.waitUntil(tellUs(c.env, id, website, mail, `Website: ${website}\nName: ${name}\nE-mail: ${mail}\nNote: ${note ?? "-"}\nNumber of the block, to undo it: ${id}\n`));
  return { website };
}

/** One mail for each request, up to a daily number. The rest waits for the list, so that nobody can flood us, or use up the mails that carry the codes. */
async function tellUs(env: Env, id: string, website: string, from: string, body: string): Promise<void> {
  const t = await take(env, "removalmails", DAY, RULES.removalMailsPerDay);
  if (t.ok && (await sendMail(env, { to: env.REMOVE_MAIL, replyTo: from, subject: `Leave me out: ${website}`, text: `Somebody asked to be left out. The block is already in place.\n\n${body}` }))) return;
  await env.DB.prepare("INSERT INTO removal_mails (removal_id, body, created_at) VALUES (?1, ?2, ?3)").bind(id, body, Date.now()).run();
}

/** For the cron: everything that waited since yesterday or longer, in one mail a day, and then it is deleted here. */
export async function sendRemovalList(env: Env): Promise<void> {
  const midnight = Math.floor(Date.now() / DAY) * DAY;
  const { results } = await env.DB.prepare("SELECT removal_id, body FROM removal_mails WHERE created_at < ?1 ORDER BY created_at, removal_id LIMIT ?2").bind(midnight, RULES.removalsInOneList).all<{ removal_id: string; body: string }>();
  if (!results.length) return;
  const t = await take(env, "removallist", DAY, 1);
  if (!t.ok) return;
  const all = results.map((r) => r.body).join("\n----\n\n");
  if (!(await sendMail(env, { to: env.REMOVE_MAIL, subject: `Leave me out: a list of ${results.length}`, text: `These people asked to be left out, and no mail of its own was sent for them. All blocks are already in place.\n\n${all}` }))) {
    await giveBack(env, t); // the next hour tries again
    return;
  }
  // 50 at a time: a statement takes at most 100 values.
  for (let i = 0; i < results.length; i += 50) {
    const some = results.slice(i, i + 50);
    await env.DB.prepare(`DELETE FROM removal_mails WHERE removal_id IN (${some.map((_, n) => `?${n + 1}`).join(", ")})`).bind(...some.map((r) => r.removal_id)).run();
  }
}

/** Deletes kept answers, to whatever question, that speak of somebody at this website who is left out now. */
async function dropCopies(env: Env, website: string): Promise<void> {
  const blocks = await blocksFor(env, website);
  // An answer about buyers stands under the website of the seller and speaks of others.
  const { results } = await env.DB.prepare("SELECT website, kind, about, body FROM answers WHERE website = ?1 OR (kind = 'buyers' AND instr(body, ?2) > 0)").bind(website, `"website":"${website}"`).all<{ website: string; kind: string; about: string; body: string }>();
  const gone: D1PreparedStatement[] = [];
  for (const row of results) {
    const said = JSON.parse(row.body) as { name?: string | null };
    if ((await isBlocked(blocks, said.name ?? null)) || (await mentionedIn(blocks, [...texts(said)]))) {
      gone.push(env.DB.prepare("DELETE FROM answers WHERE website = ?1 AND kind = ?2 AND about = ?3").bind(row.website, row.kind, row.about));
    }
  }
  if (gone.length) await env.DB.batch(gone);
}

/** Every piece of text in an answer, however deep. */
function* texts(v: unknown): Generator<string> {
  if (typeof v === "string") yield v;
  else if (typeof v === "object" && v !== null) for (const one of Object.values(v)) yield* texts(one);
}
