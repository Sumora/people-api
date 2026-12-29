import { beforeEach, describe, expect, it, vi } from "vitest";
import { runCron } from "../src/cron";
import type { Env } from "../src/env";
import { collect } from "../src/events";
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
    const twelve = vars({ EVENT_SEARCHES_PER_DAY: "12" });
    for (let i = 0; i < 12; i++) await collect(twelve, NOON);
    expect(fakes.asked).toHaveLength(6); // half of the day is over, and half an hour more
    await collect(vars({ EVENT_MODEL_USD_PER_DAY: "0.05" }), NOON);
    expect(fakes.asked).toHaveLength(6);
    await collect(vars(), NOON);
    expect(fakes.asked).toHaveLength(7);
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
    // The turn that broke is tried again.
    expect(work().map((w) => w.turn)).toEqual([0, 0]);
  });

  it("asks three times for what the finder had no time for", async () => {
    await later();
    await env.DB.prepare("INSERT INTO events (id, state, body, day, created_at, expires_at) VALUES ('firm1:funding', 'found', '{}', '2026-12-28', 0, 9e15)").run();
    says({ check: { checked: [] } });
    for (let i = 0; i < 12; i++) await collect(vars(), NOON);
    expect(work().filter((w) => w.do === "check")).toHaveLength(3);
    expect(await states()).toEqual({ "firm1:funding": "out" });
  });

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

  it("says so when the website of the seller cannot be read or sells to nobody", async () => {
    const { key } = await join();
    fakes.finder = () => ({ ...SELLER, kept: null, why: "your website cannot be read, so nobody knows what you sell" });
    expect((await askFor("buyers", key)).body).toMatchObject({ found: false, why: "your website cannot be read, so nobody knows what you sell", charged_usd: 0 });
    expect(fakes.paths).toEqual(["/seller"]);
    expect(await count("SELECT COUNT(*) AS n FROM sellers")).toBe(0);
  });
});
