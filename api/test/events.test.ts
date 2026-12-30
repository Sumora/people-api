import { beforeEach, describe, expect, it, vi } from "vitest";
import { runCron } from "../src/cron";
import { DAY, type Env } from "../src/env";
import { collect, keepStories } from "../src/events";
import { BUYERS, NO_WORK, SELLER, askFor, buyer, call, count, elsewhere, env, fakes, join, type Path } from "./help";

/** The pool of events: what fills it, what it costs, who gets in, and who is out again. */
const NOON = Date.UTC(2026, 11, 29, 12);
const story = (n: number, more: object = {}) => ({ id: `firm${n}:funding`, company: `Firm ${n}`, what: `Firm ${n} raised $4 million.`, kind: "funding", url: `https://news.example/${n}`, day: "2026-12-28", firm: "", ...more });
const event = (n: number, more: object = {}) => ({ id: `firm${n}:funding`, company: `Firm ${n}`, website: `firm${n}.com`, what: `Firm ${n} raised $4 million.`, kind: "funding", day: "2026-12-27", source: `https://news.example/${n}`, sure: "sure", ...more });
const good = (n: number, more: object = {}, lands = ["US"], needs = ["office staff"]) => ({ id: `firm${n}:funding`, event: event(n, more), lands, needs });
const vars = (more: Partial<Env> = {}): Env => ({ ...env, EVENT_SEARCHES_PER_DAY: "400", EVENT_MODEL_USD_PER_DAY: "1.5", ...more });
const rows = async (what: string) => (await env.DB.prepare(what).all<Record<string, any>>()).results;
const states = async () => Object.fromEntries((await rows("SELECT id, state FROM events ORDER BY id")).map((r) => [r.id, r.state]));
const counter = async (bucket: string) => (await env.DB.prepare("SELECT SUM(n) AS n FROM counters WHERE bucket LIKE ?1").bind(`${bucket}%`).first<number>("n")) ?? 0;
const work = () => fakes.asked as unknown as { do: string; name?: string; turn?: number; stories?: { id: string }[]; pool?: boolean }[];
/** Seven of 48 runs ask a register too. From here on 38 do not. */
const later = () => env.DB.prepare("INSERT INTO collector (id, runs) VALUES (1, 57) ON CONFLICT (id) DO UPDATE SET runs = 57").run();
/** Days as the cron sees them: every five minutes one run. `tick` says the hour. */
async function clock(live: (tick: (run: number) => number) => Promise<void>) {
  const start = Math.floor(NOON / DAY) * DAY;
  vi.useFakeTimers({ now: start, toFake: ["Date"] });
  try {
    await live((run) => (vi.setSystemTime(start + run * 300_000), run / 12));
  } finally {
    vi.useRealTimers();
  }
}
/** What the finder says to each kind of work. */
const says = (o: Partial<Record<"register" | "search" | "check", object>>) => {
  fakes.finder = (ask) => ({ ...NO_WORK, ...o[(ask as unknown as { do: "register" | "search" | "check" }).do] });
};
/** Fills the pool as the cron would. */
async function fill(...checked: object[]) {
  await later();
  const ids = checked.map((c) => (c as { id: string }).id);
  for (const id of ids) await env.DB.prepare("INSERT INTO events (id, state, body, day, created_at, expires_at) VALUES (?1, 'found', ?2, '2026-12-28', 0, 9e15)").bind(id, JSON.stringify({ id, firm: "" })).run();
  says({ check: { checked } });
  while (await count("SELECT COUNT(*) AS n FROM events WHERE state = 'found'")) await collect(vars(), NOON);
  fakes.reset();
}

describe("the collector", () => {
  beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));

  it("does nothing where the setting is missing", async () => {
    await runCron({ ...env, EVENT_SEARCHES_PER_DAY: undefined }, "*/5 * * * *");
    expect(fakes.paths).toEqual([]);
  });

  it("asks a register, searches in turn, and checks what was found, one small piece at a time", async () => {
    says({ register: { stories: [story(1, { firm: "FDA" })] }, search: { stories: [2, 3, 4, 5, 6, 7, 8, 9].map((n) => story(n)), searches: 1, model_usd: 0.002 }, check: { checked: [good(1), { id: "firm2:funding", no: "told before" }], searches: 9, model_usd: 0.004 } });
    await collect(vars(), NOON);
    expect(work().map((w) => w.do)).toEqual(["register", "search"]);
    expect(work()[1]).toMatchObject({ turn: 0 });
    expect(await count("SELECT COUNT(*) AS n FROM events WHERE state = 'found'")).toBe(9);
    await later();
    await collect(vars(), NOON);
    // The register's comes first, and no more than eight.
    expect(work().at(-1)).toMatchObject({ do: "check", pool: true, stories: { length: 8, 0: { id: "firm1:funding" } } });
    expect(await states()).toMatchObject({ "firm1:funding": "in", "firm2:funding": "out", "firm3:funding": "found" });
    expect(await rows("SELECT website, lands, needs, day FROM events WHERE state = 'in'")).toEqual([{ website: "firm1.com", lands: ",US,", needs: ",office staff,", day: "2026-12-27" }]);
    // Nothing is left of the text of what is out.
    expect(await rows("SELECT body, no FROM events WHERE state = 'out'")).toEqual([{ body: "{}", no: "told before" }]);
    // Booked is what was used, not the worst case.
    expect(await counter("events:searches")).toBe(10);
    expect(await counter("events:model")).toBe(6_000);
  });

  it("stops at the day's searches and at the day's money, spread over the day", async () => {
    await later();
    says({ search: { stories: [], searches: 1, model_usd: 0.002 } });
    const thirty = vars({ EVENT_SEARCHES_PER_DAY: "30" });
    for (let i = 0; i < 20; i++) await collect(thirty, NOON);
    expect(fakes.asked).toHaveLength(16); // half of the day is over, and an hour more
    await collect(vars({ EVENT_MODEL_USD_PER_DAY: "0.05" }), NOON);
    expect(fakes.asked).toHaveLength(16);
    await collect(vars(), NOON);
    expect(fakes.asked).toHaveLength(17);
  });

  it("lives from the registers alone when there is no search", async () => {
    says({ register: { stories: [story(1, { firm: "FDA" })] }, check: { checked: [good(1)] } });
    for (let i = 0; i < 3; i++) await collect(vars({ EVENT_SEARCHES_PER_DAY: "0" }), NOON);
    expect(work().map((w) => w.do)).not.toContain("search");
    expect(work().find((w) => w.do === "check")).toMatchObject({ pool: false });
    expect(await states()).toEqual({ "firm1:funding": "in" });
  });

  it("does one piece of work at a time, and goes on after one that broke", async () => {
    await later();
    let twice = 0;
    fakes.finder = async () => {
      await collect(vars(), NOON + 1000);
      twice++;
      throw new Error("gone");
    };
    await collect(vars(), NOON);
    expect(twice).toBe(1);
    // It may have cost something: the worst case stays booked.
    expect(await counter("events:model")).toBe(30_000);
    fakes.finder = () => NO_WORK;
    await collect(vars(), NOON);
    expect(fakes.asked).toHaveLength(2);
    // The turn that broke is not asked again, or a search that always breaks would stop everything.
    expect(work().map((w) => w.turn)).toEqual([0, 1]);
  });

  it("asks three times for what the finder had no time for", async () => {
    await later();
    await env.DB.prepare("INSERT INTO events (id, state, body, day, created_at, expires_at) VALUES ('firm1:funding', 'found', '{}', '2026-12-28', 0, 9e15)").run();
    says({ check: { checked: [] } });
    for (let i = 0; i < 12; i++) await collect(vars(), NOON);
    expect(work().filter((w) => w.do === "check")).toHaveLength(3);
    expect(await states()).toEqual({ "firm1:funding": "out" });
  });

  it("goes on past a story that always breaks the finder, and loses no other", async () => {
    await later();
    for (let n = 1; n <= 9; n++) await env.DB.prepare("INSERT INTO events (id, state, body, day, created_at, expires_at) VALUES (?1, 'found', ?2, '2026-12-28', 0, 9e15)").bind(`firm${n}:funding`, JSON.stringify(story(n))).run();
    fakes.finder = (_, path) => {
      const asked = work().at(-1)!;
      if (path !== "/collect" || asked.do !== "check") return NO_WORK;
      if (asked.stories!.some((s) => s.id === "firm1:funding")) throw new Error("the container fell over");
      return { ...NO_WORK, checked: asked.stories!.map((s) => ({ ...good(Number(s.id.match(/\d+/)![0])) })) };
    };
    for (let i = 0; i < 40; i++) await collect(vars(), NOON);
    expect(await states()).toEqual({ "firm1:funding": "out", ...Object.fromEntries([2, 3, 4, 5, 6, 7, 8, 9].map((n) => [`firm${n}:funding`, "in"])) });
    expect(await rows("SELECT body, no FROM events WHERE state = 'out'")).toEqual([{ body: "{}", no: "no time" }]);
    expect(work().filter((w) => w.stories?.some((s) => s.id === "firm1:funding"))).toHaveLength(3);
    // And the searches went on beside it, each with its own turn.
    const turns = work().filter((w) => w.do === "search").map((w) => w.turn);
    expect(turns.length).toBeGreaterThan(5);
    expect(new Set(turns).size).toBe(turns.length);
  });

  it("does not ask the same search again when it fails every time", async () => {
    await later();
    fakes.finder = () => { throw new Error("gone"); };
    for (let i = 0; i < 12; i++) await collect(vars(), NOON);
    expect(work().map((w) => w.turn)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  });

  it("drops a story that is too long, whatever it ends with, and goes on", async () => {
    await later();
    says({ search: { stories: [story(1, { url: `https://news.example/${"}".repeat(5_000)}` }), story(2)] }, check: { checked: [good(2)] } });
    for (let i = 0; i < 3; i++) await collect(vars(), NOON);
    expect(await states()).toEqual({ "firm2:funding": "in" });
    expect(await count("SELECT COUNT(*) AS n FROM events WHERE json_valid(body) = 0")).toBe(0);
  });

  it("works with any number of searches above none: fewer than one check needs are taken as that many", async () => {
    await env.DB.prepare("INSERT INTO collector (id, runs) VALUES (1, 57)").run();
    says({ search: { stories: [2, 3, 4, 5, 6, 7, 8, 9].map((n) => story(n)), searches: 1 }, check: { checked: [2, 3, 4, 5, 6, 7, 8, 9].map((n) => good(n)), searches: 10 } });
    await env.DB.prepare("INSERT INTO events (id, state, body, day, created_at, expires_at) VALUES ('firm1:funding', 'found', '{}', '2026-12-28', 0, 9e15)").run();
    await clock(async (tick) => {
      for (let run = 0; run < 576; run += 4) {
        tick(run);
        await collect(vars({ EVENT_SEARCHES_PER_DAY: "5" }));
      }
    });
    expect(await count("SELECT COUNT(*) AS n FROM events WHERE state = 'in'")).toBeGreaterThanOrEqual(8);
  });

  it("spreads 200 searches over a day: every hour something, all kinds of news, registers and searches both checked", async () => {
    // As it was on the real web: a search tells of nine, a check of eight takes ten searches, and a register has a few each time.
    const kinds = ["funding", "funding", "expansion", "expansion", "expansion", "launch", "leadership", "acquisition", "partnership"];
    let n = 0;
    const seen: { at: number; do: string; stories: { id: string; kind: string; firm: string }[] }[] = [];
    let at = 0;
    fakes.finder = (ask) => {
      const w = ask as unknown as { do: string; stories?: { id: string; kind: string; firm: string }[] };
      seen.push({ at, do: w.do, stories: w.stories ?? [] });
      if (w.do === "register") return { ...NO_WORK, stories: [++n].map((i) => story(i, { firm: "FDA", kind: "approval" })) };
      if (w.do === "search") return { ...NO_WORK, stories: kinds.map((kind) => story(++n, { kind })), searches: 1, model_usd: 0.004 };
      return { ...NO_WORK, checked: w.stories!.map((s) => ({ id: s.id, no: "not found" })), searches: Math.ceil(1.2 * w.stories!.length), model_usd: 0.006 };
    };
    const normal = vars({ EVENT_SEARCHES_PER_DAY: "200", EVENT_MODEL_USD_PER_DAY: "1.00" });
    await clock(async (tick) => {
      for (let run = 0; run < 288; run++) {
        at = tick(run);
        // A hundred questions, each with forty made-up stories.
        if (run % 3 === 0) await keepStories(env, Array.from({ length: 40 }, (_, i) => story(100_000 + run * 100 + i, { kind: "made" })), true);
        await collect(normal);
      }
    });
    expect(await counter("events:searches")).toBeLessThanOrEqual(200);
    expect(await counter("events:searches")).toBeGreaterThan(180);
    const [searched, checked] = ["search", "check"].map((what) => seen.filter((s) => s.do === what));
    expect(searched!.length).toBeGreaterThanOrEqual(10); // a round of the plan in four days, and it looks five days back
    const all = checked!.flatMap((c) => c.stories);
    expect(all.filter((s) => s.firm).length).toBeGreaterThanOrEqual(46); // whatever the registers say, but for the last hour
    // What questions bring takes only the places that would stay empty.
    expect(all.filter((s) => s.kind === "made").length).toBeLessThan(30);
    for (const kind of kinds) expect(all.filter((s) => s.kind === kind).length, kind).toBeGreaterThanOrEqual(8);
    const hours = checked!.map((c) => c.at);
    expect(hours[0]).toBeLessThan(3);
    for (let i = 1; i < hours.length; i++) expect(hours[i]! - hours[i - 1]!).toBeLessThan(3);
    // Nothing is left lying about for long.
    expect(await count("SELECT COUNT(*) AS n FROM events WHERE state = 'found' AND asked = 0")).toBeLessThan(24);
  }, 60_000);

  it("keeps an event once, however many pages tell it, and nothing without a day or a website", async () => {
    await fill(good(1), { ...good(2, { website: "firm1.com", day: "2026-12-21" }) }, { ...good(3, { website: "firm1.com", day: "2026-12-05" }) }, good(4, { day: "soon" }), good(5, { website: "" }));
    expect(await states()).toEqual({ "firm1:funding": "in", "firm2:funding": "out", "firm3:funding": "in", "firm4:funding": "out", "firm5:funding": "out" });
  });

  it("forgets events and sellers after 30 days", async () => {
    await fill(good(1), good(2, { day: "2020-01-01" }));
    await env.DB.prepare("INSERT INTO sellers VALUES ('old.com', '{}', 0, 1)").run();
    await runCron(vars(), "10 * * * *");
    expect(await states()).toEqual({ "firm1:funding": "in" });
    expect(await count("SELECT COUNT(*) AS n FROM sellers")).toBe(0);
  });
});

describe("who does not want to be named", () => {
  const leaveOut = (name: string, website: string) => call("POST", "/v1/remove", { body: { website, name, email: "a@example.org" }, headers: elsewhere() });

  it("a person: a row that speaks of them goes, and does not come back", async () => {
    await fill(good(1, { what: "Firm 1 of Ann Lee raised $4 million." }), good(2));
    await env.DB.prepare("INSERT INTO sellers VALUES ('firm1.com', '{}', 9e15, 9e15)").run();
    await leaveOut("Ann Lee", "firm1.com");
    expect(await states()).toEqual({ "firm1:funding": "out", "firm2:funding": "in" });
    expect(await count("SELECT COUNT(*) AS n FROM sellers")).toBe(0);
    await env.DB.prepare("DELETE FROM events").run();
    await fill(good(1, { title: "Ann Lee's Firm 1 has new money" }), good(2));
    expect(await states()).toEqual({ "firm1:funding": "out", "firm2:funding": "in" });
  });

  it("a person whose name is only in the link: rows, unchecked stories and other people's copies go", async () => {
    const { key } = await join();
    const link = `https://news.example/${"a".repeat(420)}/ann-lee-is-the-new-boss-of-firm-1`;
    await fill(good(1, { source: link, kind: "leadership" }), good(2));
    await env.DB.prepare("INSERT INTO events (id, state, body, day, created_at, expires_at) VALUES ('firm1:launch', 'found', ?1, '2026-12-28', 0, 9e15), ('other:launch', 'found', ?1, '2026-12-28', 0, 9e15)").bind(JSON.stringify(story(1, { url: link }))).run();
    fakes.finder = (_, path: Path) => (path === "/seller" ? SELLER : { ...BUYERS, companies: [buyer({ website: "firm1.com", source: link }), buyer({ website: "firm2.com" })] });
    expect((await askFor("buyers", key)).body.companies).toHaveLength(2);
    await leaveOut("Ann Lee", "firm1.com");
    expect(await states()).toEqual({ "firm1:funding": "out", "firm1:launch": "out", "firm2:funding": "in", "other:launch": "found" });
    expect(await count("SELECT COUNT(*) AS n FROM events WHERE id LIKE 'firm1:%' AND body <> '{}'")).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM answers")).toBe(0);
    expect((await askFor("buyers", key)).body.companies).toMatchObject([{ website: "firm2.com" }]);
  });

  it("why a story is out is kept without any address, for that can contain a name", async () => {
    await fill({ id: "firm1:funding", no: "told before: https://old.example/ann-lee-joins (www.old.example/ann-lee)" });
    const [row] = await rows("SELECT no, body FROM events");
    expect(row!.no).toMatch(/^told before/);
    expect(JSON.stringify(row)).not.toMatch(/ann|old\.example/);
  });

  it("a company: one row in never_named takes it out of the pool, the copies and every later answer", async () => {
    const { key } = await join();
    await fill(good(1), good(2));
    fakes.finder = (_, path: Path) => (path === "/seller" ? SELLER : { ...BUYERS, companies: [buyer({ website: "firm1.com" }), buyer({ website: "firm2.com" })] });
    expect((await askFor("buyers", key)).body.companies).toHaveLength(2);
    await env.DB.prepare("INSERT INTO never_named (website) VALUES ('firm1.com')").run();
    expect(await states()).toEqual({ "firm2:funding": "in" });
    const r = await askFor("buyers", key);
    expect(r.body).toMatchObject({ cached: false, companies: [{ website: "firm2.com" }], charged_usd: 0.005 });
    await env.DB.prepare("DELETE FROM events").run();
    await fill(good(1));
    expect(await states()).toEqual({ "firm1:funding": "out" });
  });
});

describe("a question and the pool", () => {
  const events = () => (fakes.asked.at(-1) as unknown as { events: { id: string }[] }).events.map((e) => e.id);

  it("gets the events of its countries, its days and its trade", async () => {
    const { key } = await join();
    await fill(good(1), good(2, {}, ["FR"]), good(3, {}, ["FR", "GB"]), good(4, {}, ["US"], ["drug making"]), good(5, { day: "2026-12-05" }), good(6, {}, ["US"], ["cloud and data", "customer service"]));
    vi.useFakeTimers({ now: NOON, toFake: ["Date"] });
    try {
      await askFor("buyers", key);
      expect(events().sort()).toEqual(["firm1:funding", "firm3:funding", "firm6:funding"]);
      await askFor("buyers", key, "acme.com&days=30");
      expect(events()).toContain("firm5:funding");
    } finally {
      vi.useRealTimers();
    }
  });

  it("reads a seller once in 30 days, and gives back what was judged", async () => {
    const { key } = await join();
    await askFor("buyers", key);
    await askFor("buyers", key, "acme.com&fresh=1");
    expect(fakes.paths).toEqual(["/seller", "/buyers", "/buyers"]);
    expect(fakes.asked.at(-1)).toMatchObject({ kept: BUYERS.kept });
    // However often it is asked: after 30 days its website is read again.
    await env.DB.prepare("UPDATE sellers SET read_at = read_at - 31 * 86400000").run();
    await askFor("buyers", key, "acme.com&fresh=1");
    expect(fakes.paths.slice(3)).toEqual(["/seller", "/buyers"]);
  });

  it("puts what a question has found on its way into the pool, to be checked", async () => {
    const { key } = await join();
    fakes.finder = (_, path) => (path === "/seller" ? SELLER : { ...BUYERS, stories: [story(1), { id: "x" }, "y"] });
    await askFor("buyers", key);
    expect(await states()).toEqual({ "firm1:funding": "found" });
  });

  it("brings five stories at the most, and they are checked after everything that the collector found itself", async () => {
    const { key } = await join();
    const made = (from: number, n: number) => Array.from({ length: n }, (_, i) => story(from + i));
    fakes.finder = (_, path) => (path === "/seller" ? SELLER : { ...BUYERS, stories: made(1, 40) });
    await askFor("buyers", key);
    expect(await count("SELECT COUNT(*) AS n FROM events")).toBe(5);
    // Not looked at in three days, they go.
    expect(await count("SELECT MAX(expires_at - created_at) / 86400000 AS n FROM events")).toBe(3);
    fakes.finder = (_, path) => (path === "/seller" ? SELLER : { ...BUYERS, stories: made(100, 40) });
    await askFor("buyers", key, "b.com");
    fakes.reset();
    await later();
    // Ten of them wait, and still the collector searches: they are no reason to stop.
    says({ search: { stories: made(200, 8), searches: 1 }, check: { checked: [] } });
    await collect(vars(), NOON);
    expect(work().map((w) => w.do)).toEqual(["search"]);
    await collect(vars(), NOON);
    expect(work()[1]!.stories!.map((s) => s.id)).toEqual(made(200, 8).map((s) => s.id));
  });

  it("a story that a question made up does not keep the real one out", async () => {
    const { key } = await join();
    fakes.finder = (_, path) => (path === "/seller" ? SELLER : { ...BUYERS, stories: [story(1, { url: "https://made-up.example/" })] });
    await askFor("buyers", key);
    await env.DB.prepare("UPDATE events SET state = 'out', body = '{}', tries = 2").run();
    await later();
    says({ search: { stories: [story(1)], searches: 1 } });
    await collect(vars(), NOON);
    expect(await rows("SELECT state, tries, json_extract(body, '$.url') AS url FROM events")).toEqual([{ state: "found", tries: 0, url: "https://news.example/1" }]);
  });

  it("with fresh=1 reads the seller again when the last time is over a day ago", async () => {
    const { key } = await join();
    await askFor("buyers", key);
    await env.DB.prepare("UPDATE sellers SET read_at = read_at - 25 * 3600000").run();
    await askFor("buyers", key, "acme.com&days=13");
    expect(fakes.paths).toEqual(["/seller", "/buyers", "/buyers"]);
    await askFor("buyers", key, "acme.com&fresh=1");
    await askFor("buyers", key, "acme.com&fresh=1");
    expect(fakes.paths.slice(3)).toEqual(["/seller", "/buyers", "/buyers"]);
    // The finder hears of it, so that it reads the pages again too.
    expect(fakes.asked.map((a) => a.fresh)).toEqual([undefined, undefined, undefined, true, true, true]);
    // A website that is shut today was read before, and that is still good.
    await env.DB.prepare("UPDATE sellers SET read_at = read_at - 25 * 3600000").run();
    fakes.finder = (_, path) => (path === "/seller" ? { ...SELLER, kept: null, why: "your website cannot be read" } : BUYERS);
    expect((await askFor("buyers", key, "acme.com&fresh=1", { env: { ACCOUNT_POOL_USD_PER_DAY: "2" } })).body).toMatchObject({ found: true });
  });

  it("says so when the website of the seller cannot be read or sells to nobody", async () => {
    const { key } = await join();
    fakes.finder = () => ({ ...SELLER, kept: null, why: "your website cannot be read, so nobody knows what you sell" });
    expect((await askFor("buyers", key)).body).toMatchObject({ found: false, why: "your website cannot be read, so nobody knows what you sell", charged_usd: 0 });
    expect(fakes.paths).toEqual(["/seller"]);
    expect(await count("SELECT COUNT(*) AS n FROM sellers")).toBe(0);
  });
});
