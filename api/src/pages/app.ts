import { accountInfo, callerBySession, lastQuestions, listKeys } from "../accounts";
import { RULES, type Ctx } from "../env";
import { html } from "../html";
import type { KindName } from "../kinds";
import { listApps } from "../oauth";
import { listPurchases } from "../shop";
import { WORDS, numbers } from "../words";
import { board } from "./ask";
import { fold, ownSearch, page, pill } from "./layout";

const dollars = (n: number) => `$${n.toFixed(n === 0 || Math.round(n * 1000) % 10 === 0 ? 2 : 3)}`;
const day = (iso: string) => `${new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}`;
const moment = (iso: string) => `${new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" })}`;

export async function app(c: Ctx): Promise<Response> {
  const by = await callerBySession(c);
  if (!by) return new Response(null, { status: 303, headers: { location: "/start", "cache-control": "no-store" } });
  const n = numbers(c.env);
  const [bought, me, keys, asked, apps] = await Promise.all([listPurchases(c.env, by.accountId), accountInfo(c.env, by.accountId), listKeys(c.env, by.accountId), lastQuestions(c.env, by.accountId), listApps(c.env, by.accountId)]);
  return page(c, {
    title: "Your account | Sumora Free API",
    here: "/app",
    own: true,
    scripts: ["app.js"],
    body: html`
<section class="top">
<div class="w">
<h1 class="quiet-h1">Your account</h1>
<p class="left" aria-live="polite"><b id="left">${dollars(me.credit_left_usd)}</b> <span>of credit left</span></p>
<p class="sub"><span id="answers">${n.left(me.credit_left_usd)}</span> ${n.counted.toLowerCase()}. Today: <span id="count">${me.questions_today}</span> asked, <span id="used">${dollars(me.used_today_usd)}</span> used.</p>
</div>
</section>

<section class="sec" aria-labelledby="try">
<div class="w">
<h2 id="try">Ask something</h2>
${board(c, { to: "/v1", help: html`A real question, paid from your credit. It takes 2 to 30 seconds.` })}
</div>
</section>

<section class="sec" aria-labelledby="keys-title">
<div class="w">
<h2 id="keys-title">Keys</h2>
<p class="sub">Make one for each program. Then you can delete one without stopping the others.</p>
<div class="new-key" id="new-key" hidden><output class="key" id="key" aria-labelledby="key-label"></output><p class="act"><button class="btn" type="button" id="copy-key">Copy the key</button></p><p class="fine" id="key-label" tabindex="-1">Your new key. Copy it now, we cannot show it again.</p></div>
<ul class="keys" id="keys">
${keys.map((k) => html`<li data-id="${k.id}"><strong>${k.name}</strong><code>ppl_live_…${k.last4}</code><span>since ${day(k.created_at)}</span><button type="button" class="link" data-delete aria-label="Delete the key ${k.name}">Delete</button></li>`)}
</ul>
<p class="fine" id="no-keys"${keys.length > 0 && html` hidden`}>You have no key yet.</p>
<form id="make-key" novalidate>
<label class="sr" for="key-name">Name of a new key</label>
${pill(html`<input id="key-name" name="name" type="text" maxlength="60" placeholder="Name it, like My script" autocomplete="off" aria-describedby="key-say">`, "Make a key")}
<p id="key-say" class="say" role="alert"></p>
</form>
</div>
</section>

<section class="sec" aria-labelledby="apps-title">
<div class="w">
<h2 id="apps-title" tabindex="-1">Connected apps</h2>
<p class="sub">Add <code>${c.url.origin}/mcp</code> in Claude, ChatGPT or Cursor and sign in, without a key. <a href="/docs#agents">How</a></p>
<ul class="keys" id="apps">
${apps.map((a) => html`<li data-id="${a.id}"><strong>${a.name}</strong>${a.place !== a.name && html`<span>${a.place}</span>`}<span>since ${day(a.created_at)}</span><button type="button" class="link" data-delete aria-label="Disconnect ${a.name}">Disconnect</button></li>`)}
</ul>
<p class="fine" id="no-apps"${apps.length > 0 && html` hidden`}>No app is connected yet.</p>
<p id="app-say" class="say" role="alert"></p>
</div>
</section>

${n.packs.length > 0 && html`<section class="sec" aria-labelledby="buy">
<div class="w">
<h2 id="buy">Buy credit</h2>
<p class="sub">Paid once, no subscription, and it does not run out with time. Tax is added at the checkout.</p>
<p class="told" id="bought" role="status" hidden></p>
<ul class="shop">${n.packs.map((p) => html`<li><button type="button" data-pack="${p.id}" aria-label="Buy for ${p.pay}: ${p.get} of credit, ${p.enough}"><b>${p.pay}</b><strong>${p.enough}</strong><small>${p.extra ? `${p.get} of credit, ${p.extra} on us` : `${p.get} of credit`}</small><span class="btn s">Buy</span></button></li>`)}</ul>
<p class="say" id="buy-say" role="alert"></p>
${bought.some((b) => b.state !== "open") && html`<h3 class="m">What you bought</h3><ul class="bought">${bought.filter((b) => b.state !== "open").map((b) => html`<li>${day(b.created_at)}: ${dollars(b.credit_usd)} of credit for ${dollars(b.price_usd)}${b.state === "refunded" && ", given back"}</li>`)}</ul>`}
</div>
</section>`}

<section class="sec">
<div class="w folds">
${fold(`Your questions of the last ${RULES.keepLogDays} days`, html`<p>The last 50, times in UTC. We write down the website and the question, never what we found.</p>
<table class="log" role="table"><thead class="sr" role="rowgroup"><tr role="row"><th role="columnheader" scope="col">Website</th><th role="columnheader" scope="col">Question</th><th role="columnheader" scope="col">When</th><th role="columnheader" scope="col">Answer</th><th role="columnheader" scope="col">Cost</th></tr></thead><tbody id="rows" role="rowgroup">
${asked.map((q) => html`<tr role="row"><th role="rowheader" scope="row">${q.website}</th><td role="cell">${WORDS[q.kind as KindName].short}</td><td role="cell">${moment(q.asked_at)}</td><td role="cell" class="${q.found ? "yes" : "no"}">${q.found ? "Found" : "Nothing"}</td><td role="cell" class="num">${dollars(q.charged_usd)}</td></tr>`)}
</tbody></table>
<p id="no-rows"${asked.length > 0 && html` hidden`}>Nothing yet. Ask above, or <a href="/docs">with your key</a>.</p>`, "asked")}
${fold("Use your own search key", html`<p>Have an account at a search service? Send its key with your question. When your key paid for the search, an answer costs ${n.ownPrice}, and you do not wait for the free daily searches.</p>
${ownSearch(c)}
<p>We use it for this one question and do not store it. <a href="/docs#own-search">How it works</a></p>`, "own-key")}
${fold("Delete my account", html`<p>Your address, keys, connected apps, questions and credit are deleted at once and cannot come back. One thing stays: a scrambled fingerprint of your address, so that nobody gets the free credit twice. A new account with this address starts at $0. In the backup of our database the rest is still there for up to 30 days, and then gone too.</p>
<p><button type="button" class="link bad" id="delete-account">Delete my account</button></p>`, "leave")}
</div>
<dialog id="sure" aria-labelledby="sure-title"><h2 id="sure-title">Delete everything?</h2><p class="sub">All your keys stop working at once, and <span id="sure-left">${dollars(me.credit_left_usd)}</span> of credit is lost, also credit you bought.</p><p class="say" id="sure-say" role="alert"></p><p class="act"><button type="button" class="btn bad" id="sure-yes">Yes, delete everything</button><button type="button" class="btn dark" id="sure-no" autofocus>No, keep it</button></p></dialog>
</section>`,
  });
}
