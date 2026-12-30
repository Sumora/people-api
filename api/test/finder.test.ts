import { describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env";
import { runCron } from "../src/cron";
import { Finder, sayTo } from "../src/finder";
import { ANN, env } from "./help";

/** A finder object without a real container: it counts how often it goes there. */
function made(o: { starts?: boolean; seconds?: () => Promise<void>; says?: () => Response } = {}) {
  const trips: string[] = [];
  const f = Object.create(Finder.prototype) as any;
  const container = { running: false };
  let status = "stopped";
  Object.assign(f, {
    ctx: { container },
    asking: 0,
    seenOpen: false,
    getState: async () => ({ status }),
    renewActivityTimeout: () => trips.push("stay awake"),
    startAndWaitForPorts: async () => {
      trips.push("knock");
      if (o.starts === false) throw new Error("no container");
      container.running = true;
      status = "healthy";
    },
    containerFetch: async (url: string) => {
      trips.push(new URL(url).pathname);
      await o.seconds?.();
      return o.says?.() ?? Response.json(ANN);
    },
  });
  return { f, trips, stop: () => (container.running = false), sick: () => (status = "running") };
}

function two(first: any, second: any, near?: string) {
  const got: { name: string; hint?: string }[] = [];
  const FINDER = {
    idFromName: (name: string) => name,
    get: (name: string, more?: { locationHint?: string }) => {
      got.push({ name, hint: more?.locationHint });
      return name.endsWith("0") ? first : second;
    },
  };
  return { e: { ...env, FINDER_URL: undefined, FINDER, FINDER_NEAR: near } as unknown as Env, got };
}
const ask = (e: Env) => sayTo(e, "/find", "{}");

describe("the containers of the finder", () => {
  it("are asked at once when they are up, and started when they are not", async () => {
    const one = made();
    await one.f.ask("/find", "{}", "s");
    await one.f.ask("/find", "{}", "s");
    await one.f.ask("/find", "{}", "s");
    expect(one.trips).toEqual(["knock", "/find", "/find", "/find"]);
    one.stop();
    await one.f.ask("/find", "{}", "s");
    one.sick();
    await one.f.ask("/find", "{}", "s");
    expect(one.trips.slice(4)).toEqual(["knock", "/find", "knock", "/find"]);
  });

  it("leave the second one asleep as long as the first has room", async () => {
    const [a, b] = [made(), made()];
    const { e } = two(a.f, b.f);
    for (let n = 0; n < 20; n++) expect((await ask(e))?.body).toMatchObject({ name: "Ann Lee" });
    expect(a.trips).toHaveLength(21);
    expect(b.trips).toEqual([]);
  });

  it("share many questions, and take 24 at once before one has to wait for a place", async () => {
    let end = () => {};
    const gate = new Promise<void>((r) => (end = r));
    const [a, b] = [made({ seconds: () => gate }), made({ seconds: () => gate })];
    const { e } = two(a.f, b.f);
    const all = [];
    const steps = [[3, 0], [3, 3], [12, 3], [12, 12], [13, 12]];
    for (const [n, step] of [3, 3, 9, 9, 1].entries()) {
      for (let i = 0; i < step; i++) all.push(ask(e));
      await vi.waitFor(() => expect([a.f.asking, b.f.asking]).toEqual(steps[n]));
    }
    end();
    expect((await Promise.all(all)).every((r) => r?.status === 200)).toBe(true);
    expect([a.f.asking, b.f.asking]).toEqual([0, 0]);
  });

  it("stand in for each other when one does not start, and say so when none does", async () => {
    const [a, b] = [made({ starts: false }), made()];
    expect((await ask(two(a.f, b.f).e))?.asked).toBe(true);
    const dead = [made({ starts: false }), made({ starts: false })] as const;
    expect(await ask(two(dead[0].f, dead[1].f).e)).toMatchObject({ asked: false, status: 503 });
    expect(dead.map((d) => d.trips)).toEqual([["knock"], ["knock"]]);
    expect([a.f.asking, dead[0].f.asking]).toEqual([0, 0]);
  });

  it("stay awake only when the setting says so, and only the first one", async () => {
    const [a, b] = [made(), made({ starts: false })];
    const { e } = two(a.f, b.f, "enam");
    await runCron(e, "*/5 * * * *");
    expect(a.trips).toEqual([]);
    await runCron({ ...e, FINDER_AWAKE: "1" }, "10 * * * *");
    expect(a.trips).toEqual([]);
    await runCron({ ...e, FINDER_AWAKE: "1" }, "*/5 * * * *");
    expect([a.trips, b.trips]).toEqual([["knock", "stay awake"], []]);
    await runCron({ ...two(b.f, a.f).e, FINDER_AWAKE: "1" }, "*/5 * * * *"); // one that does not start stops nothing
  });

  it("stand in for one that is being replaced and has not begun with the question", async () => {
    const leaving = '{"error": "leaving", "message": "this server is about to stop and has not begun with it", "cost_usd": 0, "model_usd": 0, "searches": 0}';
    for (const [status, text] of [
      [503, leaving],
      [503, "There is no Container instance available at this time.\nThis is likely because"],
      [500, "Failed to start container: Container did not start after 8000ms"],
      [500, "Error proxying request to container: The container is not listening in the TCP address 10.0.0.1:8080"],
    ] as const) {
      const [a, b] = [made({ says: () => new Response(text, { status }) }), made()];
      expect((await ask(two(a.f, b.f).e))?.body, text).toMatchObject({ name: "Ann Lee" });
      expect([a.trips, b.trips], text).toEqual([["knock", "/find"], ["knock", "/find"]]);
      const both = [made({ says: () => new Response(text, { status }) }), made({ says: () => new Response(text, { status }) })] as const;
      expect(await ask(two(both[0].f, both[1].f).e), text).toMatchObject({ asked: false, status: 503 });
      expect(both.map((one) => one.trips.length), text).toEqual([2, 2]);
    }
  });

  it("do not stand in when it may have begun, or has an answer of its own", async () => {
    for (const [status, text] of [
      [500, "Container suddenly disconnected, try again"],
      [500, "Error proxying request to container: internal error"],
      [500, '{"error": "broken", "message": "the finder broke on this one"}'],
      [503, '{"error": "busy", "message": "too many questions at once"}'],
      [502, '{"trouble": "Failed to start container: "}'],
      [200, '{"error": "leaving"}'],
    ] as const) {
      const [a, b] = [made({ says: () => new Response(text, { status }) }), made()];
      expect(await ask(two(a.f, b.f).e), text).toMatchObject({ asked: true, status });
      expect(b.trips, text).toEqual([]);
    }
  });

  it("do not ask a second time when the question had begun", async () => {
    const [a, b] = [made({ seconds: async () => { throw new Error("gone"); } }), made()];
    expect(await ask(two(a.f, b.f).e)).toBeNull();
    expect(b.trips).toEqual([]);
    expect(a.f.asking).toBe(0);
  });

  it("are looked after in the place that the setting names, and where they always were without one", async () => {
    const [a, b] = [made(), made()];
    const plain = two(a.f, b.f), near = two(a.f, b.f, "enam");
    await ask(plain.e);
    await ask(near.e);
    expect(plain.got).toEqual([{ name: "instance-0", hint: undefined }, { name: "instance-1", hint: undefined }]);
    expect(near.got).toEqual([{ name: "enam-0", hint: "enam" }, { name: "enam-1", hint: "enam" }]);
  });
});
