import { describe, expect, it, vi } from "vitest";
import { ANN, NOBODY, SHOP, ask, bearer, booksAreRight, call, count, env, fakes, join, joinWeb, setCredit, web } from "./help";

const b64 = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b)));

async function sign(body: string, id: string, time: number, secret = SHOP.DODO_WEBHOOK_KEY): Promise<string> {
  const raw = Uint8Array.from(atob(secret.replace("whsec_", "")), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return `v1,${b64(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${id}.${time}.${body}`)))}`;
}

let n = 0;
async function tell(type: string, data: object, o: { secret?: string; time?: number; change?: (body: string) => string } = {}) {
  const body = JSON.stringify({ business_id: "b", type, timestamp: "", data });
  const id = `msg_${n++}`;
  const time = o.time ?? Math.floor(Date.now() / 1000);
  const signature = await sign(body, id, time, o.secret);
  return call("POST", "/hooks/dodo", { body: o.change ? o.change(body) : body, headers: { "webhook-id": id, "webhook-timestamp": String(time), "webhook-signature": `v1,AAAA ${signature}` }, env: SHOP });
}

const buy = (key: string, pack = "10") => call("POST", "/v1/buy", { body: { pack }, headers: bearer(key), env: SHOP });
const payment = (over: object = {}) => {
  const c = fakes.checkouts.at(-1)!;
  return { payment_id: `pay_${fakes.checkouts.length}`, checkout_session_id: `cks_${fakes.checkouts.length}`, total_amount: 1190, currency: "USD", refund_status: null, product_cart: c.product_cart, metadata: c.metadata, ...over };
};
const left = async (key: string) => (await call("GET", "/v1/account", { headers: bearer(key) })).body.credit_left_usd as number;
const purse = async () => (await env.DB.prepare("SELECT search_micro AS n FROM accounts").first<number>("n"))!;

describe("buying credit", () => {
  it("opens a checkout with a fixed price, and adds the credit when Dodo says it is paid", async () => {
    const { key } = await join("ann@example.org");
    const r = await buy(key, "100");
    expect(r).toMatchObject({ status: 201, body: { checkout_url: "https://checkout.dodopayments.com/session/cks_1" } });
    expect(fakes.checkouts[0]).toMatchObject({ product_cart: [{ product_id: "pdt_100", quantity: 1 }], metadata: { purchase_id: r.body.purchase_id }, feature_flags: { allow_discount_code: false } });
    expect(await left(key)).toBe(1);
    expect((await tell("payment.succeeded", payment())).body).toEqual({ received: true });
    expect(await left(key)).toBe(109);
    expect(await purse()).toBe(90_000_000); // the pack's own share
    expect((await call("GET", "/v1/purchases", { headers: bearer(key) })).body.purchases).toMatchObject([{ id: r.body.purchase_id, price_usd: 100, credit_usd: 108, state: "paid" }]);
    await booksAreRight();
  });

  it("adds it once, however often and however parallel the message comes", async () => {
    const { key } = await join();
    await buy(key);
    const all = await Promise.all([1, 2, 3, 4].map(() => tell("payment.succeeded", payment())));
    expect(all.map((r) => r.status)).toEqual([200, 200, 200, 200]);
    await tell("payment.succeeded", payment());
    expect(await left(key)).toBe(11);
    await booksAreRight();
  });

  it("believes only messages that Dodo signed, unchanged and fresh", async () => {
    const { key } = await join();
    await buy(key);
    const now = Math.floor(Date.now() / 1000);
    const bad = [
      await tell("payment.succeeded", payment(), { secret: "whsec_b3RoZXItb3RoZXItb3RoZXI=" }),
      await tell("payment.succeeded", payment(), { change: (b) => b.replace("1190", "1191") }),
      await tell("payment.succeeded", payment(), { time: now - 400 }),
      await tell("payment.succeeded", payment(), { time: now + 400 }),
      await call("POST", "/hooks/dodo", { body: { type: "payment.succeeded", data: payment() }, env: SHOP }),
      await call("POST", "/hooks/dodo", { body: { type: "payment.succeeded", data: payment() }, headers: { "webhook-id": "1", "webhook-timestamp": String(now), "webhook-signature": "v1,not-base64!" }, env: SHOP }),
      // A server without a key must believe nobody.
      await call("POST", "/hooks/dodo", { body: "{}", headers: { "webhook-id": "1", "webhook-timestamp": String(now), "webhook-signature": "v1,AAAA" }, env: { ...SHOP, DODO_WEBHOOK_KEY: "" } }),
    ];
    expect(bad.map((r) => r.status)).toEqual([401, 401, 401, 401, 401, 401, 401]);
    expect(await left(key)).toBe(1);
  });

  it("is not fooled by a cheap payment that names a dear purchase", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { key } = await join();
    await buy(key, "100");
    for (const over of [
      { checkout_session_id: "cks_other" },
      { checkout_session_id: null },
      { product_cart: [{ product_id: "pdt_10", quantity: 1 }] },
      { product_cart: [{ product_id: "pdt_100", quantity: 1 }, { product_id: "pdt_10", quantity: 1 }] },
      { product_cart: null },
      { total_amount: 0 },
      { refund_status: "full" },
    ]) expect((await tell("payment.succeeded", payment(over))).status).toBe(200);
    expect(await left(key)).toBe(1);
    expect(log).toHaveBeenCalledTimes(7);
    log.mockClear();
    // Other things sold in the same Dodo account are none of our business.
    await tell("payment.succeeded", payment({ metadata: {} }));
    await tell("subscription.active", { subscription_id: "x" });
    await tell("refund.succeeded", { payment_id: "pay_else", refund_id: "r" });
    expect(log).not.toHaveBeenCalled();
  });

  it("does nothing for a failed payment, an unknown pack or a shop that is closed", async () => {
    const { key } = await join();
    await buy(key);
    await tell("payment.failed", payment());
    expect(await left(key)).toBe(1);
    expect((await buy(key, "7")).status).toBe(400);
    const closed = { DODO_API_KEY: SHOP.DODO_API_KEY, DODO_WEBHOOK_KEY: SHOP.DODO_WEBHOOK_KEY };
    for (const e of [{}, { ...SHOP, DODO_WEBHOOK_KEY: "" }, { ...SHOP, DODO_API_KEY: "" }, closed]) {
      expect(await call("POST", "/v1/buy", { body: { pack: "10" }, headers: bearer(key), env: e })).toMatchObject({ status: 503, body: { error: "shop_closed" } });
    }
    expect(fakes.checkouts).toHaveLength(1);
    const me = await joinWeb();
    expect((await call("POST", "/v1/buy", { body: { pack: "10" }, headers: { cookie: me.cookie, origin: "https://evil.test" }, env: SHOP })).status).toBe(403);
  });
});

describe("money that goes back", () => {
  it("takes the credit along, once, and never below zero", async () => {
    const { key } = await join();
    await buy(key);
    await tell("payment.succeeded", payment());
    await ask(key);
    expect(await left(key)).toBe(10.98);
    const refund = { payment_id: "pay_1", refund_id: "ref_1", is_partial: false, amount: 1190 };
    await Promise.all([tell("refund.succeeded", refund), tell("refund.succeeded", refund)]);
    await tell("refund.succeeded", refund);
    expect(await left(key)).toBe(0.98);
    expect(await purse()).toBe(0);
    // The bank wants it back too: this purchase has nothing more to give.
    await tell("dispute.opened", { payment_id: "pay_1", dispute_id: "d1", amount: "11.90" });
    expect(await left(key)).toBe(0.98);
    expect((await call("GET", "/v1/purchases", { headers: bearer(key) })).body.purchases[0].state).toBe("refunded");
    await booksAreRight();
  });

  it("takes only a part after a partial refund, and only what is still there after a dispute", async () => {
    const { key } = await join();
    await buy(key);
    await tell("payment.succeeded", payment());
    await tell("refund.succeeded", { payment_id: "pay_1", refund_id: "ref_1", is_partial: true, amount: 595, currency: "USD" });
    expect(await left(key)).toBe(6);
    // In between 4.50 of it was spent.
    await env.DB.batch([
      env.DB.prepare("INSERT INTO ledger SELECT 'spent', id, 'question', 'settled', -4500000, 1 FROM accounts"),
      env.DB.prepare("UPDATE accounts SET balance_micro = balance_micro - 4500000"),
    ]);
    expect(await left(key)).toBe(1.5);
    await tell("dispute.opened", { payment_id: "pay_1", dispute_id: "d1", amount: "11.90" });
    expect(await left(key)).toBe(0);
    await booksAreRight();
  });

  it("takes nothing after a partial refund in other money, and says so loudly", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { key } = await join();
    await buy(key);
    await tell("payment.succeeded", payment({ total_amount: 100_000, currency: "INR" })); // 1000 rupees
    for (const [id, currency] of [["r1", "USD"], ["r2", null], ["r3", undefined]] as const) await tell("refund.succeeded", { payment_id: "pay_1", refund_id: id, is_partial: true, amount: 595, currency });
    expect(await left(key)).toBe(11);
    expect(log).toHaveBeenCalledTimes(3);
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/^BY HAND: payment pay_1 was in INR, its partial refund r1 is in USD/));
    await tell("refund.succeeded", { payment_id: "pay_1", refund_id: "r4", is_partial: true, amount: 50_000, currency: "INR" });
    expect(await left(key)).toBe(6);
    // All of it is all of it, in any money.
    await tell("refund.succeeded", { payment_id: "pay_1", refund_id: "r5", is_partial: false, amount: 595, currency: "USD" });
    expect(await left(key)).toBe(1);
    await booksAreRight();
  });

  it("gives the credit of a payment that was partly refunded before we heard of it, less that part", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { key } = await join();
    await buy(key);
    const refund = { payment_id: "pay_1", refund_id: "r1", is_partial: true, amount: 595, currency: "USD", status: "succeeded" };
    await tell("refund.succeeded", refund);
    await tell("payment.succeeded", payment({ refund_status: "partial", refunds: [refund, { ...refund, refund_id: "r2", status: "failed" }] }));
    expect(await left(key)).toBe(6);
    await tell("refund.succeeded", refund);
    expect(await left(key)).toBe(6);
    expect(log).not.toHaveBeenCalled();
    // Not told how much: the buyer gets what they paid for, and a person looks at it.
    const other = await join();
    await buy(other.key);
    await tell("payment.succeeded", payment({ refund_status: "partial" }));
    expect(await left(other.key)).toBe(11);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("by hand"));
    await booksAreRight();
  });

  it("sells nothing more to an account whose bank wants money back", async () => {
    const { key } = await join();
    await buy(key);
    await tell("payment.succeeded", payment());
    await tell("dispute.opened", { payment_id: "pay_1", dispute_id: "d1" });
    expect(await buy(key)).toMatchObject({ status: 403, body: { error: "disputed" } });
    expect(fakes.checkouts).toHaveLength(1);
    const other = await join();
    expect((await buy(other.key)).status).toBe(201);
  });
});

describe("a pack", () => {
  it("fills in the buyer's address only for somebody signed in, not for whoever has a key", async () => {
    const me = await joinWeb("ann@example.org");
    await buy(me.key);
    expect(fakes.checkouts[0]!.customer).toBeUndefined();
    await call("POST", "/v1/buy", { body: { pack: "10" }, headers: { cookie: me.cookie, ...web }, env: SHOP });
    expect(fakes.checkouts[1]!.customer).toEqual({ email: "ann@example.org" });
  });

  it("brings enough for its searches: 64 of 79 names found at 1.3 cents each", async () => {
    const real = (env.PACKS as { credit_usd: number; usd: number; search_share?: number }[]);
    expect(real).toHaveLength(3);
    for (const p of real) expect((p.credit_usd / 0.02) * (79 / 64) * 0.013, `${p.usd}`).toBeLessThan(p.usd * (p.search_share ?? Number(env.PAID_SEARCH_SHARE)));
    const { key } = await join();
    for (const search_share of [0, 1.5, -1, "x"]) {
      vi.spyOn(console, "error").mockImplementation(() => {});
      expect((await call("POST", "/v1/buy", { body: { pack: "10" }, headers: bearer(key), env: { ...SHOP, PACKS: [{ ...SHOP.PACKS[0]!, search_share: search_share as number }] } })).status).toBe(500);
    }
  });
});

describe("searches of somebody who paid", () => {
  const empty = { POOL_USD_PER_DAY: "0" };

  it("do not wait for the free pool, and are booked on the purchase", async () => {
    const { key } = await join();
    await buy(key);
    await tell("payment.succeeded", payment());
    expect((await ask(key, "acme.com", { env: empty })).body).toMatchObject({ found: true, charged_usd: 0.02 });
    expect(fakes.asked[0]!.pool).toBe(true);
    expect(await purse()).toBe(8_500_000 - 5_000);
    expect(await count("SELECT COUNT(*) AS n FROM pool")).toBe(0);
  });

  it("can never cost us more than the share of what was paid, also for free answers", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { key } = await join();
    await buy(key);
    await tell("payment.succeeded", payment());
    await env.DB.prepare("UPDATE accounts SET search_micro = 45000").run();
    fakes.finder = async (a) => (await new Promise((r) => setTimeout(r, 15)), a.pool ? { ...NOBODY, cost_usd: 0.02 } : NOBODY);
    const all = await Promise.all([1, 2, 3].map((i) => ask(key, `n${i}.com`, { env: empty })));
    expect(all.map((r) => r.status).sort()).toEqual([200, 200, 503]);
    expect(fakes.asked.filter((a) => a.pool)).toHaveLength(2);
    expect(await purse()).toBe(5_000);
    // After that the account is like everybody else: the free pool, if there is something in it.
    fakes.finder = () => ANN;
    expect((await ask(key, "n4.com")).body.found).toBe(true);
    expect(await purse()).toBe(5_000);
    expect(await count("SELECT used_micro AS n FROM pool")).toBe(5_000);
    await booksAreRight();
  });
});

describe("what people see", () => {
  it("shows packs where they are for sale and says nothing of them where they are not", async () => {
    const me = await joinWeb("a@example.org");
    const pages = ["/", "/docs", "/terms", "/privacy", "/app"];
    for (const p of pages) {
      const open = await call("GET", p, { headers: { cookie: me.cookie }, env: SHOP });
      const shut = await call("GET", p, { headers: { cookie: me.cookie } });
      expect(open.text, p).toMatch(/\$108|Dodo Payments/);
      expect(shut.text, p).not.toMatch(/\$108|Dodo|data-pack/);
      expect(open.text).not.toMatch(/undefined|\[object|null</);
    }
    expect((await call("GET", "/docs", { env: SHOP })).text).not.toContain("nothing to buy yet");
    await setCredit(0);
    expect((await call("POST", "/v1/who", { body: { website: "acme.com" }, headers: { cookie: me.cookie, ...web }, env: SHOP })).body.message).toContain("/app#buy");
    expect((await ask(me.key)).body.message).toContain("nothing to buy yet");
  });

  it("deletes purchases with the account; a late payment is reported, not lost in silence", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const me = await joinWeb("a@example.org");
    await buy(me.key);
    await call("DELETE", "/v1/account", { headers: { cookie: me.cookie, ...web } });
    expect(await count("SELECT COUNT(*) AS n FROM purchases")).toBe(0);
    expect((await tell("payment.succeeded", payment())).status).toBe(200);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("pay_1"));
    expect(await count("SELECT COUNT(*) AS n FROM accounts")).toBe(0);
  });
});
