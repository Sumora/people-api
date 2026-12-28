import type { Caller } from "./accounts";
import { DAY, RULES, usd, type Ctx, type Env, type Pack } from "./env";
import { randomText } from "./crypto";
import { ApiError, bad, readText, slowDown } from "./http";
import { take } from "./limits";

/**
 * Credit packs, paid at Dodo Payments. Three rules:
 *  - Only Dodo's signed message adds credit, never the page a buyer comes back to.
 *  - A message counts once, and only for the checkout that we opened ourselves.
 *  - Bought credit brings its own money for web searches (PAID_SEARCH_SHARE of the price, or the pack's own search_share). So buyers
 *    do not wait for the free pool, and nobody can cost more than they paid.
 */
export const shopIsOpen = (env: Env): boolean => Boolean(env.DODO_API_KEY && env.DODO_WEBHOOK_KEY && packs(env).length);

/** Packs without a real product are not shown. */
export const packs = (env: Env): Pack[] => (typeof env.PACKS === "string" ? (JSON.parse(env.PACKS || "[]") as Pack[]) : (env.PACKS ?? [])).filter((p) => p.product && !p.product.includes("REPLACE"));

const micro = (dollars: number, what: string): number => {
  if (!Number.isFinite(dollars) || dollars <= 0) throw new Error(`${what} is not a number`);
  return Math.round(dollars * 1e6);
};

export async function buy(c: Ctx, { accountId, bySession }: Caller, input: Record<string, unknown>): Promise<{ purchase_id: string; checkout_url: string }> {
  const { env } = c;
  if (!shopIsOpen(env)) throw new ApiError(503, "shop_closed", "There is nothing to buy here right now.");
  const pack = packs(env).find((p) => p.id === String(input.pack ?? ""));
  if (!pack) throw bad(`"pack" has to be one of: ${packs(env).map((p) => p.id).join(", ")}.`);
  const share = Number(pack.search_share ?? env.PAID_SEARCH_SHARE);
  if (!(share > 0 && share <= 1)) throw new Error("the search share of a pack is not between 0 and 1");
  const price = micro(pack.usd, "a pack's usd");
  const credit = micro(pack.credit_usd, "a pack's credit_usd");

  const disputed = await env.DB.prepare("SELECT 1 FROM purchases WHERE account_id = ?1 AND disputed = 1 LIMIT 1").bind(accountId).first();
  if (disputed) throw new ApiError(403, "disputed", "The bank wants the money for an earlier purchase of this account back. Until that is settled it cannot buy more. Please write to support@trysumora.com.");

  const t = await take(env, `buy:${accountId}`, DAY, RULES.checkoutsPerDay);
  if (!t.ok) throw slowDown("Too many checkouts today. Please write to us if something does not work.", t.resetIn);
  const account = await env.DB.prepare("SELECT email FROM accounts WHERE id = ?1").bind(accountId).first<{ email: string }>();
  if (!account) throw new ApiError(401, "bad_key", "This account does not exist any more.");

  const id = `buy_${randomText(20)}`;
  const session = await openCheckout(env, {
    product_cart: [{ product_id: pack.product, quantity: 1 }],
    // Filled in only for somebody who is signed in: whoever finds a key must not learn the address behind it.
    ...(bySession && { customer: { email: account.email } }),
    metadata: { purchase_id: id },
    return_url: `${c.url.origin}/app?bought=${id}#buy`,
    cancel_url: `${c.url.origin}/app#buy`,
    // The price is fixed: a discount code made for something else must not work here.
    feature_flags: { allow_discount_code: false, allow_phone_number_collection: false },
  });
  await env.DB.prepare(
    `INSERT INTO purchases (id, account_id, pack, product, session_id, price_micro, credit_micro, search_micro, state, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'open', ?9)`,
  )
    .bind(id, accountId, pack.id, pack.product, session.id, price, credit, Math.floor(price * share), Date.now())
    .run();
  return { purchase_id: id, checkout_url: session.url };
}

async function openCheckout(env: Env, body: unknown): Promise<{ id: string; url: string }> {
  const trouble = new ApiError(503, "try_again", "The payment page could not be opened. Nothing was charged. Please try again in a minute.", {}, { "retry-after": "60" });
  let said: { session_id?: unknown; checkout_url?: unknown };
  try {
    const res = await fetch(new URL("/checkouts", env.DODO_URL), {
      method: "POST",
      headers: { authorization: `Bearer ${env.DODO_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      await res.body?.cancel();
      console.error(`Dodo answered ${res.status} to a new checkout`);
      throw trouble;
    }
    said = await res.json();
  } catch (e) {
    if (e !== trouble) console.error("Dodo could not be reached");
    throw trouble;
  }
  if (typeof said.session_id !== "string" || typeof said.checkout_url !== "string") throw trouble;
  // Buyers go only to Dodo, or in local work to the stand-in at DODO_URL.
  const to = new URL(said.checkout_url);
  if (to.origin !== new URL(env.DODO_URL).origin && !(to.protocol === "https:" && /(^|\.)dodopayments\.com$/.test(to.hostname))) throw trouble;
  return { id: said.session_id, url: to.href };
}

export async function listPurchases(env: Env, accountId: string) {
  const { results } = await env.DB.prepare("SELECT id, pack, price_micro, credit_micro, state, created_at FROM purchases WHERE account_id = ?1 ORDER BY created_at DESC, id LIMIT 50")
    .bind(accountId)
    .all<{ id: string; pack: string; price_micro: number; credit_micro: number; state: string; created_at: number }>();
  return results.map((p) => ({ id: p.id, pack: p.pack, price_usd: usd(p.price_micro), credit_usd: usd(p.credit_micro), state: p.state, created_at: new Date(p.created_at).toISOString() }));
}

// ── What Dodo tells us ───────────────────────────────────────────────────────────────────────────

/** Checks a message by the Standard Webhooks rules: signed with our key and at most 5 minutes old. */
async function isFromDodo(env: Env, headers: Headers, body: string): Promise<boolean> {
  const [id, time, signatures] = ["webhook-id", "webhook-timestamp", "webhook-signature"].map((h) => headers.get(h));
  if (!env.DODO_WEBHOOK_KEY || !id || !time || !signatures || !/^\d{1,12}$/.test(time)) return false;
  if (Math.abs(Date.now() / 1000 - Number(time)) > 300) return false;
  const bytes = (b64: string) => Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
  const key = await crypto.subtle.importKey("raw", bytes(env.DODO_WEBHOOK_KEY.replace(/^whsec_/, "")), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const signed = new TextEncoder().encode(`${id}.${time}.${body}`);
  for (const one of signatures.split(" ").slice(0, 10)) {
    if (!one.startsWith("v1,")) continue;
    try {
      if (await crypto.subtle.verify("HMAC", key, bytes(one.slice(3)), signed)) return true;
    } catch {}
  }
  return false;
}

interface Told {
  type?: string;
  data?: {
    payment_id?: string;
    checkout_session_id?: string | null;
    total_amount?: number;
    currency?: string | null;
    refund_status?: string | null;
    refunds?: Refund[] | null;
    product_cart?: { product_id: string; quantity: number }[] | null;
    metadata?: Record<string, unknown> | null;
    refund_id?: string;
    is_partial?: boolean;
    amount?: number | string | null;
    dispute_id?: string;
  };
}

interface Refund {
  refund_id?: string;
  is_partial?: boolean;
  amount?: number | string | null;
  currency?: string | null;
  status?: string;
}

/** Always answers "received" to what is real but not ours: the same Dodo account may sell other things. */
export async function dodoHook(c: Ctx): Promise<{ received: true }> {
  const { env } = c;
  const body = await readText(c.req, RULES.hookBytes);
  if (!(await isFromDodo(env, c.req.headers, body))) throw new ApiError(401, "bad_signature", "This message is not signed by Dodo Payments.");
  const { type, data } = JSON.parse(body) as Told;
  if (type === "payment.succeeded" && data) await paid(env, data);
  else if (type === "refund.succeeded" && data?.payment_id && data.refund_id) {
    await refunded(env, data.payment_id, data);
  } else if (type === "dispute.opened" && data?.payment_id && data.dispute_id) {
    await env.DB.prepare("UPDATE purchases SET disputed = 1 WHERE payment_id = ?1").bind(data.payment_id).run();
    await takeBack(env, data.payment_id, `dispute_${data.dispute_id}`, null);
  }
  return { received: true };
}

async function paid(env: Env, d: NonNullable<Told["data"]>): Promise<void> {
  const id = d.metadata?.purchase_id;
  if (typeof id !== "string" || !id.startsWith("buy_") || !d.payment_id) return; // something else was sold
  const row = await env.DB.prepare("SELECT p.product, p.session_id, p.payment_id FROM purchases p JOIN accounts a ON a.id = p.account_id WHERE p.id = ?1").bind(id).first<{ product: string; session_id: string; payment_id: string | null }>();
  // Somebody could put another person's purchase number, or a dearer one, into a payment link of their own.
  // So it has to be the checkout we opened, with what we put into it.
  const cart = d.product_cart ?? [];
  const right = row && row.session_id === d.checkout_session_id && cart.length === 1 && cart[0]!.product_id === row.product && cart[0]!.quantity === 1 && Number(d.total_amount) > 0;
  if (row?.payment_id === d.payment_id) return; // the same message again
  // A part of it may have gone back before we heard of the payment: then the credit comes first, and the part goes after.
  const partly = d.refund_status === "partial";
  if (!right || row.payment_id || (d.refund_status && !partly)) {
    console.error(`payment ${d.payment_id} fits no open purchase: look at it in the Dodo dashboard`);
    return;
  }
  // All three look at state = 'open' and run in one transaction: a message that comes twice adds credit once.
  const open = "FROM purchases WHERE id = ?1 AND state = 'open'";
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE accounts SET balance_micro = balance_micro + (SELECT credit_micro ${open}), search_micro = search_micro + (SELECT search_micro ${open})
       WHERE id = (SELECT account_id ${open})`,
    ).bind(id),
    env.DB.prepare(`INSERT INTO ledger (id, account_id, kind, state, delta_micro, created_at) SELECT id, account_id, 'purchase', 'settled', credit_micro, ?2 ${open}`).bind(id, Date.now()),
    env.DB.prepare("UPDATE purchases SET state = 'paid', payment_id = ?2, paid_total = ?3, currency = ?4 WHERE id = ?1 AND state = 'open'").bind(id, d.payment_id, Number(d.total_amount), d.currency ?? null),
  ]);
  if (!partly) return;
  const back = (d.refunds ?? []).filter((r) => r.refund_id && r.status === "succeeded");
  if (!back.length) console.error(`payment ${d.payment_id} was partly refunded and does not say how much: take that credit back by hand`);
  for (const r of back) await refunded(env, d.payment_id, r);
}

/**
 * One refund. A part can be compared with the payment only in the same money: somebody pays in
 * rupees, and Dodo may tell of the refund in dollars. Then nothing is taken, and a person looks at it.
 */
async function refunded(env: Env, paymentId: string, r: Refund): Promise<void> {
  if (!r.is_partial) return takeBack(env, paymentId, `refund_${r.refund_id}`, null);
  const p = await env.DB.prepare("SELECT currency FROM purchases WHERE payment_id = ?1").bind(paymentId).first<{ currency: string | null }>();
  if (p && (!p.currency || p.currency !== r.currency)) {
    console.error(`BY HAND: payment ${paymentId} was in ${p.currency ?? "unknown money"}, its partial refund ${r.refund_id} is in ${r.currency ?? "unknown money"}. No credit was taken back.`);
    return;
  }
  await takeBack(env, paymentId, `refund_${r.refund_id}`, Number(r.amount));
}

/**
 * Money went back to the buyer, or their bank wants it back: the credit goes as well, in the same
 * part, as far as it is still there. `part` is the amount of a partial refund, null for all of it.
 */
async function takeBack(env: Env, paymentId: string, lineId: string, part: number | null): Promise<void> {
  if (part !== null && !(part > 0)) {
    console.error(`refund of payment ${paymentId} does not say how much: take the credit back by hand`);
    return;
  }
  const p = await env.DB.prepare("SELECT id, credit_micro, search_micro, paid_total FROM purchases WHERE payment_id = ?1").bind(paymentId).first<{ id: string; credit_micro: number; search_micro: number; paid_total: number }>();
  if (!p) return; // not ours, or the account is gone
  const share = part !== null && p.paid_total > 0 ? Math.min(1, part / p.paid_total) : 1;
  const credit = Math.ceil(p.credit_micro * share);
  const search = Math.ceil(p.search_micro * share);
  // The line stands as 'reserved' only inside this transaction. It says how much really went.
  const fresh = "SELECT delta_micro FROM ledger WHERE id = ?1 AND state = 'reserved'";
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO ledger (id, account_id, kind, state, delta_micro, created_at)
       SELECT ?1, a.id, 'refund', 'reserved', -MIN(a.balance_micro, ?3, p.credit_micro - p.taken_micro), ?4
       FROM purchases p JOIN accounts a ON a.id = p.account_id WHERE p.id = ?2 ON CONFLICT (id) DO NOTHING`,
    ).bind(lineId, p.id, credit, Date.now()),
    env.DB.prepare(
      `UPDATE accounts SET balance_micro = balance_micro + (${fresh}), search_micro = MAX(0, search_micro - ?2)
       WHERE id = (SELECT account_id FROM ledger WHERE id = ?1 AND state = 'reserved')`,
    ).bind(lineId, search),
    env.DB.prepare(
      `UPDATE purchases SET taken_micro = MIN(credit_micro, taken_micro + ?3), state = CASE WHEN taken_micro + ?3 >= credit_micro THEN 'refunded' ELSE state END
       WHERE id = ?2 AND EXISTS (${fresh})`,
    ).bind(lineId, p.id, credit),
    env.DB.prepare("UPDATE ledger SET state = 'settled' WHERE id = ?1").bind(lineId),
  ]);
}
