import { describe, expect, it } from "vitest";
import { ANN, HOME, NOBODY, call, env, fakes } from "./help";

/** One question without an account. */
const from = { origin: HOME };
const pool = async () => (await env.DB.prepare("SELECT used_micro AS n FROM pool").first<number>("n")) ?? 0;
const ask = (body: object, o: { headers?: Record<string, string>; env?: object } = {}) => call("POST", "/try", { body, headers: { ...from, ...o.headers }, env: o.env });

describe("a question without an account", () => {
  it("is answered, says nothing of money, and comes out of the pool", async () => {
    const r = await ask({ ask: "who", website: "https://www.acme.com/about" });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ found: true, name: "Ann Lee", website: "acme.com" });
    expect(r.body).not.toHaveProperty("charged_usd");
    expect(r.body).not.toHaveProperty("credit_left_usd");
    expect(await pool()).toBe(5_000);
    // The second time it is a copy.
    expect((await ask({ ask: "who", website: "acme.com" })).body.cached).toBe(true);
    expect(fakes.asked).toHaveLength(1);
  });

  it("ends after so many a day for a network, and a typing mistake does not count", async () => {
    const few = { env: { TRIES_PER_DAY: "2" } };
    expect((await ask({ ask: "who", website: "no website" }, few)).status).toBe(400);
    expect((await ask({ ask: "constructor", website: "a.com" }, few)).status).toBe(400);
    for (const kind of ["who", "company"]) expect((await ask({ ask: kind, website: "a.com" }, few)).status).toBe(200);
    expect((await ask({ ask: "signals", website: "a.com" }, few)).body).toMatchObject({ error: "tries_used_up", tries_a_day: 2 });
    expect((await ask({ ask: "signals", website: "a.com" }, { ...few, headers: { "cf-connecting-ip": "198.51.100.4" } })).status).toBe(200);
  });

  it("ends for all when their part of the pool is used up, and what found nothing counts too", async () => {
    fakes.finder = () => ({ ...NOBODY, cost_usd: 0.02 });
    const small = { env: { TRY_USD_PER_DAY: "0.03" } };
    expect((await ask({ ask: "who", website: "a.com" }, small)).body.found).toBe(false);
    expect((await ask({ ask: "who", website: "b.com" }, small)).body.error).toBe("tries_used_up");
    expect((await ask({ ask: "who", website: "b.com" }, { env: { TRY_USD_PER_DAY: "0" } })).body.error).toBe("tries_used_up");
    // A copy costs nothing, so it is still there.
    expect((await ask({ ask: "who", website: "a.com" }, small)).status).toBe(200);
  });

  it("only for our own pages, and no key or other field gets through", async () => {
    expect((await call("POST", "/try", { body: { ask: "who", website: "a.com" } })).status).toBe(403);
    expect((await ask({ ask: "who", website: "a.com" }, { headers: { origin: "https://evil.test" } })).status).toBe(403);
    const other = { env: { TRY_ORIGINS: "https://friend.test, https://second.test" }, headers: { origin: "https://second.test", "x-search-provider": "linkup", "x-search-key": "sk" } };
    const r = await ask({ ask: "who", website: "a.com", company: "Other", fresh: 1 }, other);
    expect(r.headers.get("access-control-allow-origin")).toBe("https://second.test");
    expect(fakes.asked[0]).toEqual({ website: "a.com", pool: true });
    const pre = await call("OPTIONS", "/try", { headers: from });
    expect([pre.status, pre.headers.get("access-control-allow-origin")]).toEqual([204, HOME]);
  });

  it("keeps to those who asked to be left out", async () => {
    await call("POST", "/v1/remove", { body: { website: "acme.com", name: ANN.name, email: "ann@example.org" }, headers: from });
    expect((await ask({ ask: "who", website: "acme.com" })).body).toMatchObject({ found: false, name: null });
  });
});

it("the front page can send people elsewhere", async () => {
  expect((await call("GET", "/")).status).toBe(200);
  const r = await call("GET", "/", { env: { HOME_URL: "https://acme.com/api" } });
  expect([r.status, r.headers.get("location")]).toEqual([302, "https://acme.com/api"]);
});
