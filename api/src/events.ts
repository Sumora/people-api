import { DAY, MINUTE, RULES, usdToMicro, whole, type Env } from "./env";
import { sayTo } from "./finder";
import { blocksFor, mentionedIn } from "./leftout";
import { giveBack, take } from "./limits";
import { date, list, object, type Raw } from "./tidy";

/**
 * The pool of events that "buyers" chooses from. What has happened at companies in the last days is
 * the same for every seller, so it is collected and checked once, in the background: the cron gives
 * the finder one small piece of work at a time, and what comes back is kept here.
 */

const REGISTERS = ["medicines", "devices", "trials", "grants", "us", "eu", "uk", "sec"];
/** A register is asked in each of the first runs of so many: every four hours. */
const REGISTER_ROUND = 48;
/** A row that is longer is not kept. Cut off it would be no JSON any more, and stop every later run. */
const MOST_LETTERS = 4_000;

const DAY_TEXT = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const text = (v: unknown, most: number): string => (typeof v === "string" ? v.slice(0, most) : "");

/** For the cron. One piece of work, or nothing when another one is still going on or the day's money is spent. */
export async function collect(env: Env, now = Date.now()): Promise<void> {
  if (!env.EVENT_SEARCHES_PER_DAY) return;
  const wanted = whole(env.EVENT_SEARCHES_PER_DAY, "EVENT_SEARCHES_PER_DAY");
  // With fewer than one check may take, stories would be found and never checked.
  const searches = wanted && Math.max(wanted, RULES.searchesAtOnce);
  const money = usdToMicro(env.EVENT_MODEL_USD_PER_DAY ?? "1", "EVENT_MODEL_USD_PER_DAY");
  const at = await env.DB.prepare("INSERT INTO collector (id, runs, busy_until) VALUES (1, 1, ?1) ON CONFLICT (id) DO UPDATE SET runs = runs + 1, busy_until = ?1 WHERE busy_until < ?2 RETURNING runs, turn")
    .bind(now + 4 * MINUTE, now)
    .first<{ runs: number; turn: number }>();
  if (!at) return;
  try {
    const register = REGISTERS[at.runs % REGISTER_ROUND];
    if (register) await keepStories(env, (await piece(env, { do: "register", name: register }))?.stories);

    // What waits is checked first: what a register says, then what most sellers live from, and what a question has brought at the very end.
    // Where little waits more is searched for, but every third time that little is checked as well.
    const { results: waiting } = await env.DB.prepare("SELECT id, body, tries, asked FROM events WHERE state = 'found' ORDER BY asked, tries, json_extract(body, '$.firm') = '', json_extract(body, '$.kind') IN ('launch', 'partnership', 'leadership'), day DESC, id LIMIT ?1")
      .bind(RULES.storiesAtOnce)
      .all<{ id: string; body: string; tries: number; asked: number }>();
    const isCheck = waiting.filter((r) => !r.asked).length === RULES.storiesAtOnce || (waiting.length > 0 && (at.runs % 3 === 0 || searches === 0));
    if (!isCheck && searches === 0) return;
    // Whatever had no answer is asked again by itself: it may be the one that broke the others.
    const batch = waiting[0]?.tries ? waiting.slice(0, 1) : waiting.filter((r) => !r.tries);
    const part = isCheck ? batch.length / RULES.storiesAtOnce : 1;

    // Over the day evenly, so that the events are fresh, and a mistake does not cost the whole day.
    const soFar = Math.min(1, (now % DAY) / DAY + 1 / 24);
    const wants = [
      { bucket: "events:model", most: Math.floor(money * soFar), amount: Math.ceil(RULES.collectWorstMicro * part) },
      ...(searches ? [{ bucket: "events:searches", most: Math.floor(searches * soFar), amount: isCheck ? Math.ceil(RULES.searchesAtOnce * part) : 1 }] : []),
    ];
    const taken = [];
    for (const w of wants) {
      const t = await take(env, w.bucket, DAY, w.most, w.amount);
      if (!t.ok) {
        for (const one of taken) await giveBack(env, one.t, one.amount);
        return;
      }
      taken.push({ t, amount: w.amount });
    }
    // Counted before it is asked: what breaks the finder must not be asked for ever. A story has three tries.
    await env.DB.batch(
      isCheck
        ? batch.map((r) => env.DB.prepare("UPDATE events SET tries = tries + 1, no = 'no time', state = CASE WHEN tries > 1 THEN 'out' ELSE state END, body = CASE WHEN tries > 1 THEN '{}' ELSE body END WHERE id = ?1").bind(r.id))
        : [env.DB.prepare("UPDATE collector SET turn = turn + 1 WHERE id = 1")],
    );
    const answer = await piece(env, isCheck ? { do: "check", stories: batch.map((r) => object(JSON.parse(r.body))), pool: searches > 0 } : { do: "search", turn: at.turn });
    if (!answer) return; // It may have cost something, so it stays booked as the worst case.
    const used = [Math.ceil((Number(answer.model_usd) || 0) * 1e6), Number(answer.searches) || 0];
    for (const [i, one] of taken.entries()) await giveBack(env, one.t, one.amount - used[i]!);
    if (isCheck) await settle(env, batch.map((r) => r.id), answer);
    else await keepStories(env, answer.stories);
  } finally {
    await env.DB.prepare("UPDATE collector SET busy_until = 0 WHERE id = 1").run();
  }
}

async function piece(env: Env, work: Raw): Promise<Raw | null> {
  const said = await sayTo(env, "/collect", JSON.stringify(work), RULES.collectSeconds);
  if (said?.status === 200) return said.body;
  console.error(`collector ${String(work.do)}: trouble, status ${said?.status ?? 0}`);
  return null;
}

/**
 * Writes down what a headline or a register says. What is there already stays as it is. Says how many were new.
 * `asked`: a question found them on its way. A stranger can have a hand in these, so they are few, they wait until the
 * collector has nothing of its own to check, and they give way when the collector finds the same itself.
 */
export async function keepStories(env: Env, stories: unknown, asked = false): Promise<number> {
  const now = Date.now();
  const rows = (Array.isArray(stories) ? stories.slice(0, 300) : []).map(object).flatMap((s) => {
    const id = text(s.id, 200);
    return id && text(s.company, 200) && text(s.what, 400) ? [{ id, body: JSON.stringify(s), day: date(s.day) ?? "" }] : [];
  }).filter((r) => r.body.length <= MOST_LETTERS).slice(0, asked ? RULES.storiesOfQuestion : 300);
  if (!rows.length) return 0;
  const done = await env.DB.batch(
    rows.map((r) =>
      env.DB.prepare(
        `INSERT INTO events (id, state, body, day, asked, created_at, expires_at) VALUES (?1, 'found', ?2, ?3, ?6, ?4, ?5)
         ON CONFLICT (id) DO UPDATE SET state = 'found', body = excluded.body, day = excluded.day, asked = 0, tries = 0, no = NULL, expires_at = excluded.expires_at
         WHERE asked = 1 AND excluded.asked = 0 AND state <> 'in'`,
      ).bind(r.id, r.body, r.day, now, now + (asked ? RULES.keepAskedDays : RULES.keepEventDays) * DAY, asked ? 1 : 0),
    ),
  );
  return done.reduce((n, r) => n + r.meta.changes, 0);
}

/** What the check has said of each. What it had no time for stays as it is, and is asked again. */
async function settle(env: Env, asked: string[], said: Raw): Promise<void> {
  const checked = new Map(list(said.checked).map(object).map((c) => [text(c.id, 200), c]));
  for (const id of asked) {
    const c = checked.get(id);
    if (c?.event) await letIn(env, id, c);
    else if (c) await out(env, id, text(c.no, 200) || "no reason given");
  }
}

/** Only that it was looked at and why it is out: no text, and no address, for that can contain the name of a person. */
const out = (env: Env, id: string, no: string) => env.DB.prepare("UPDATE events SET state = 'out', body = '{}', website = NULL, no = ?2 WHERE id = ?1").bind(id, no.replace(/\S*(?:\/\/|\w\.\w)\S*/g, "…")).run();
/** Every text of a row, the addresses whole: a name can stand at their end. */
const textsOf = (row: Raw): string[] => Object.values(row).map((v) => text(v, MOST_LETTERS));

async function letIn(env: Env, id: string, c: Raw): Promise<void> {
  const event = object(c.event);
  const body = JSON.stringify(event);
  const website = text(event.website, 200);
  const day = date(event.day);
  if (!website || !day || body.length > MOST_LETTERS) return void (await out(env, id, "half an answer"));
  if (await env.DB.prepare("SELECT 1 FROM never_named WHERE website = ?1").bind(website).first()) return void (await out(env, id, "does not want to be named"));
  // Somebody there asked to be left out: a row that speaks of them does not come in.
  const blocks = await blocksFor(env, website);
  if (await mentionedIn(blocks, textsOf(event))) return void (await out(env, id, "left out"));
  // Of one event one row, however many pages tell it in however many ways.
  const near = Date.parse(day);
  const other = await env.DB.prepare("SELECT 1 FROM events WHERE state = 'in' AND website = ?1 AND day BETWEEN ?2 AND ?3 AND id <> ?4").bind(website, DAY_TEXT(near - 9 * DAY), DAY_TEXT(near + 9 * DAY), id).first();
  if (other) return void (await out(env, id, "told already"));
  const words = (v: unknown) => `,${list(v).filter((w): w is string => typeof w === "string" && !w.includes(",")).join(",")},`;
  await env.DB.prepare("UPDATE events SET state = 'in', body = ?2, website = ?3, lands = ?4, needs = ?5, day = ?6, no = NULL, expires_at = ?7 WHERE id = ?1")
    .bind(id, body, website, words(c.lands), words(c.needs), day, near + RULES.keepEventDays * DAY)
    .run();
}

// ── For one question ─────────────────────────────────────────────────────────────────────────────

/** What we know of this seller, unless it is too old. */
export async function sellerOf(env: Env, website: string, maxAge = RULES.keepSellerDays * DAY): Promise<Raw | null> {
  const row = await env.DB.prepare("SELECT body FROM sellers WHERE website = ?1 AND read_at > ?2").bind(website, Date.now() - maxAge).first<{ body: string }>();
  return row ? object(JSON.parse(row.body)) : null;
}

/** Kept for 30 days from the day its website was read, however often it is asked for. */
export async function keepSeller(env: Env, website: string, kept: unknown, isNew: boolean): Promise<void> {
  if (!kept || typeof kept !== "object") return;
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO sellers (website, body, read_at, expires_at) VALUES (?1, ?2, ?3, ?4)
     ON CONFLICT (website) DO UPDATE SET body = excluded.body, read_at = CASE WHEN ?5 THEN excluded.read_at ELSE read_at END, expires_at = CASE WHEN ?5 THEN excluded.expires_at ELSE expires_at END`,
  )
    .bind(website, JSON.stringify(kept), now, now + RULES.keepSellerDays * DAY, isNew ? 1 : 0)
    .run();
}

/** Every event of these days that could fit this seller by country and by what it brings, as JSON. The finder chooses. */
export async function eventsFor(env: Env, selling: Raw, days: number): Promise<string[]> {
  const words = (v: unknown, most: number) => list(v).filter((w): w is string => typeof w === "string" && /^[\w &-]{1,40}$/.test(w)).slice(0, most);
  const needs = words(selling.needs, 3);
  const lands = words(selling.lands, 40);
  if (!needs.length) return [];
  const values: (string | number)[] = [DAY_TEXT(Date.now() - days * DAY)];
  const any = (column: string, some: string[]) => `(${some.map((w) => `instr(${column}, ?${values.push(`,${w},`)}) > 0`).join(" OR ")})`;
  const where = [`state = 'in' AND day >= ?1 AND ${any("needs", needs)}`, ...(lands.length ? [any("lands", lands)] : [])].join(" AND ");
  const { results } = await env.DB.prepare(`SELECT body FROM events WHERE ${where} ORDER BY day DESC, id LIMIT 1500`).bind(...values).all<{ body: string }>();
  return results.map((r) => r.body);
}

/** Which of these companies do not want to be named? */
export async function neverNamed(env: Env, websites: string[]): Promise<Set<string>> {
  if (!websites.length) return new Set();
  const { results } = await env.DB.prepare(`SELECT website FROM never_named WHERE website IN (${websites.map((_, i) => `?${i + 1}`).join(", ")})`).bind(...websites).all<{ website: string }>();
  return new Set(results.map((r) => r.website));
}

/** Somebody asked to be left out: rows of their company that speak of them go at once, also in an address or still unchecked, and what we read of its website. */
export async function dropEvents(env: Env, website: string): Promise<void> {
  const blocks = await blocksFor(env, website);
  // Whose website it is, nobody knows before the check. The id begins with the name of the company: "boltworks:funding" can be boltworks.com and boltworks-group.com.
  const label = website.split(".")[0]!.replaceAll("-", "");
  const { results } = await env.DB.prepare("SELECT id, body FROM events WHERE website = ?1 OR (state = 'found' AND (instr(id, ?2) = 1 OR instr(?2, substr(id, 1, instr(id, ':') - 1)) = 1 OR instr(body, ?1) > 0))")
    .bind(website, label)
    .all<{ id: string; body: string }>();
  for (const row of results) if (await mentionedIn(blocks, textsOf(object(JSON.parse(row.body))))) await out(env, row.id, "left out");
  await env.DB.prepare("DELETE FROM sellers WHERE website = ?1").bind(website).run();
}
