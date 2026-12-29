import { accountInfo, callerBySession, lastQuestions, listKeys } from "../accounts";
import { RULES, usd, type Ctx, type Env } from "../env";
import { html } from "../html";
import type { KindName } from "../kinds";
import { listPurchases } from "../shop";
import { NAMES, WORDS, numbers } from "../words";
import { board } from "./ask";
import { ARROW, gap, go, ground, ownSearch, page, way } from "./layout";

const dollars = (n: number) => `$${n.toFixed(n === 0 || Math.round(n * 1000) % 10 === 0 ? 2 : 3)}`;
const day = (iso: string) => `${new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}`;
const moment = (iso: string) => `${new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" })}`;

/** All credit this account ever got, less what was given back: how long the ribbon is when nothing is spent. */
async function everGot(env: Env, accountId: string): Promise<number> {
  const row = await env.DB.prepare("SELECT COALESCE(SUM(delta_micro), 0) AS n FROM ledger WHERE account_id = ?1 AND kind != 'question' AND state = 'settled'").bind(accountId).first<{ n: number }>();
  return usd(row?.n ?? 0);
}

export async function app(c: Ctx): Promise<Response> {
  const by = await callerBySession(c);
  if (!by) return new Response(null, { status: 303, headers: { location: "/start", "cache-control": "no-store" } });
  const n = numbers(c.env);
  const [bought, me, keys, asked, got] = await Promise.all([listPurchases(c.env, by.accountId), accountInfo(c.env, by.accountId), listKeys(c.env, by.accountId), lastQuestions(c.env, by.accountId), everGot(c.env, by.accountId)]);
  return page(c, {
    title: "Your account | Sumora Free API",
    here: "/app",
    own: true,
    scripts: ["app.js"],
    body: html`
<section class="top account">
${way("credit", [[-6, 82, 120, 0.05, 0, -14, 78], [14, 87, 128, 0.15, 0, 16, 82], [34, 79, 128, 0.9, 0, 40, 76], [54, 85, 128, 1.1, 0, 62, 82], [74, 89, 128, 1.9, 0, 82, 84], [92, 79, 124, 2.1, 0, 100, 78], [108, 70, 120, 2.2, 0, 116, 75]], { meter: true })}
<div class="w">
<h1 class="lead">Your account</h1>
<nav class="words" aria-label="On this page"><a href="#try">Ask something</a><a href="#keys-title">Keys</a><a href="#asked">Your questions</a>${n.packs.length > 0 && html`<a href="#buy">Buy credit</a>`}<a href="#own-key">Own search key</a></nav>
<dl class="credit" aria-live="polite">
<div class="is-left"><dt>Credit left</dt><dd id="left" data-got="${got}" data-long="${Math.min(8, dollars(me.credit_left_usd).length)}">${dollars(me.credit_left_usd)}</dd></div>
<div><dt>${n.counted}</dt><dd id="answers">${n.left(me.credit_left_usd)}</dd></div>
<div><dt>Used today</dt><dd id="used">${dollars(me.used_today_usd)}</dd></div>
<div><dt>Asked today</dt><dd id="count">${me.questions_today}</dd></div>
</dl>
</div>
</section>

<section class="sec" aria-labelledby="try">
<div class="w">
<h2 class="h2" id="try" data-wet>Ask something</h2>
<p class="sub">This is a real question. It costs the same as one with a key: ${n.onePrice ? `${n.price.who} for an answer` : NAMES.map((k, i) => html`${i > 0 && ", "}${n.price[k]} for ${WORDS[k].unit}`)}. Nothing found is free.</p>
${board(c, { to: "/v1", help: html`An answer takes 2 to 30 seconds.` })}
</div>
</section>

<section class="sec keys-s" aria-labelledby="keys-title">
${way("keys", [[108, -16, 150, 0.1, 0, 112, -6], [84, -4, 170, 0.25, 40, 106, 4], [88, 16, 170, 0.1, 60, 114, 14], [106, 26, 180, 0.3, 30, 120, 30]])}
<div class="w">
<h2 class="h2" id="keys-title" data-wet>Keys</h2>
<p class="sub">One for each program, so that you can delete one without stopping the others. Only here can you make a key or delete another one, not with a key. At most ${RULES.keysPerAccount}.</p>
<ul class="keys" id="keys">
${keys.map((k) => html`<li data-id="${k.id}"><strong>${k.name}</strong><code>ppl_live_…${k.last4}</code><span>since ${day(k.created_at)}</span><button type="button" class="link" data-delete aria-label="Delete the key ${k.name}">Delete</button></li>`)}
</ul>
<p class="none" id="no-keys"${keys.length > 0 && html` hidden`}>You have no key yet.</p>
<div class="new-key" id="new-key" hidden><output class="key" id="key" aria-labelledby="key-label"></output><p class="act"><button class="btn l" type="button" id="copy-key">Copy the key</button><span id="key-label" tabindex="-1">Your new key. We cannot show it again, so copy it now.</span></p></div>
<form id="make-key" class="make" novalidate>
<div class="say-it"><label for="key-name">Make a key<span class="sr">. Name of a new key</span> for</label> <span class="say-row">${gap(html`<input id="key-name" name="name" type="text" size="1" maxlength="60" placeholder="My script" autocomplete="off" aria-describedby="key-say">`, "My script")}${go("Make a key")}</span></div>
<p id="key-say" class="say" role="alert"></p>
</form>
</div>
</section>

<section class="sec" aria-labelledby="asked">
<div class="w">
<h2 class="h2" id="asked" data-wet>Your last ${RULES.keepLogDays} days</h2>
<p class="sub">The last 50 questions, times in UTC. We write down the website and the question, never what we found.</p>
<table class="log" role="table"><thead class="sr" role="rowgroup"><tr role="row"><th role="columnheader" scope="col">Website</th><th role="columnheader" scope="col">Question</th><th role="columnheader" scope="col">When</th><th role="columnheader" scope="col">Answer</th><th role="columnheader" scope="col">Cost</th></tr></thead><tbody id="rows" role="rowgroup">
${asked.map((q) => html`<tr role="row"><th role="rowheader" scope="row">${q.website}</th><td role="cell">${WORDS[q.kind as KindName].short}</td><td role="cell">${moment(q.asked_at)}</td><td role="cell" class="${q.found ? "yes" : "no"}">${q.found ? "Found" : "Nothing"}</td><td role="cell" class="num">${dollars(q.charged_usd)}</td></tr>`)}
</tbody></table>
<p class="none" id="no-rows"${asked.length > 0 && html` hidden`}>Nothing yet. Ask above, or <a href="/docs">with your key</a>.</p>
</div>
</section>

${n.packs.length > 0 && html`<section class="sec sun" aria-labelledby="buy">
${ground("sun", 0)}
<div class="w">
<h2 class="h2" id="buy" data-wet>Buy credit</h2>
<p class="sub">Paid once, no subscription, and it does not run out with time. You pay at Dodo Payments, tax is added there. Bought credit does not wait for the free daily searches.</p>
<p class="told" id="bought" role="status" hidden></p>
<ul class="shop">${n.packs.map((p) => html`<li><button type="button" data-pack="${p.id}" aria-label="Buy for ${p.pay}: ${p.get} of credit, ${p.enough}"><b>${p.pay}</b><span><strong>${p.enough}</strong><small>${p.get} of credit${p.extra && `, ${p.extra} on us`}</small></span>${ARROW}</button></li>`)}</ul>
<p class="say" id="buy-say" role="alert"></p>
${bought.some((b) => b.state !== "open") && html`<h3 class="h3">What you bought</h3><ul class="bought">${bought.filter((b) => b.state !== "open").map((b) => html`<li>${day(b.created_at)}: ${dollars(b.credit_usd)} of credit for ${dollars(b.price_usd)}${b.state === "refunded" && ", given back"}</li>`)}</ul>`}
</div>
</section>`}

<section class="sec ink" aria-labelledby="own-key">
${ground("ink", 1)}
<div class="w">
<h2 class="h2" id="own-key" data-wet>Your own search key</h2>
<p class="sub">Have an account at a search service? Send its key with your question. When your key paid for the search, an answer costs ${n.ownPrice}, and you do not wait for the free daily searches.</p>
${ownSearch(c)}
<p class="sub">We use it for this one question and do not store it. <a href="/docs#own-search">How it works</a></p>
</div>
</section>

<section class="sec" aria-labelledby="leave">
<div class="w">
<h2 class="h2 m" id="leave">Delete my account</h2>
<p class="sub">Your address, keys, questions and credit are deleted at once and cannot come back. One thing stays: a scrambled fingerprint of your address, so that nobody gets the free credit twice. A new account with this address starts at $0. In the backup of our database the rest is still there for up to 30 days, and then gone too.</p>
<p class="act"><button type="button" class="link bad" id="delete-account">Delete my account</button></p>
<dialog id="sure" aria-labelledby="sure-title"><div class="w"><h2 class="h2" id="sure-title">Delete everything?</h2><p class="sub">All your keys stop working at once, and <span id="sure-left">${dollars(me.credit_left_usd)}</span> of credit is lost, also credit you bought.</p><p class="say" id="sure-say" role="alert"></p><div class="act"><button type="button" class="btn bad" id="sure-yes">Yes, delete everything</button><button type="button" class="btn ink" id="sure-no" autofocus>No, keep it</button></div></div></dialog>
</div>
</section>`,
  });
}
