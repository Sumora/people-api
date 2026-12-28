import { accountInfo, callerBySession, lastQuestions, listKeys } from "../accounts";
import { RULES, type Ctx } from "../env";
import { html } from "../html";
import type { KindName } from "../kinds";
import { DAYS } from "../kinds/signals";
import { listPurchases } from "../shop";
import { NAMES, WORDS, numbers } from "../words";
import { page } from "./layout";

const dollars = (n: number) => `$${n.toFixed(n === 0 || Math.round(n * 1000) % 10 === 0 ? 2 : 3)}`;
const day = (iso: string) => `${new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}`;
const moment = (iso: string) => `${new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" })}`;

export async function app(c: Ctx): Promise<Response> {
  const by = await callerBySession(c);
  if (!by) return new Response(null, { status: 303, headers: { location: "/start", "cache-control": "no-store" } });
  const n = numbers(c.env);
  const [bought, me, keys, asked] = await Promise.all([listPurchases(c.env, by.accountId), accountInfo(c.env, by.accountId), listKeys(c.env, by.accountId), lastQuestions(c.env, by.accountId)]);
  return page(c, {
    title: "Your account | Sumora Free API",
    here: "/app",
    own: true,
    scripts: ["app.js"],
    body: html`
<section class="frame top">
<h1>Your account</h1>
<dl class="stats" aria-live="polite">
<div><dt>Credit left</dt><dd id="left">${dollars(me.credit_left_usd)}</dd>${n.packs.length > 0 && html`<dd class="more"><a href="#buy">Buy more</a></dd>`}</div>
<div><dt>Used today</dt><dd id="used">${dollars(me.used_today_usd)}</dd></div>
<div><dt>Asked today</dt><dd id="count">${me.questions_today}</dd></div>
</dl>
</section>

<section class="frame sec" aria-labelledby="try">
<div class="two">
<div><h2 id="try">Try it</h2><p>This is a real question. It costs the same as one with a key: ${NAMES.map((k, i) => html`${i > 0 && ", "}${n.price[k]} for ${WORDS[k].unit}`)}. Nothing found is free.</p></div>
<div>
<form id="ask" class="form inline" novalidate>
<fieldset><legend>What do you want to know?</legend><div class="pick">
${NAMES.map((k, i) => html`<label><input type="radio" name="kind" value="${k}"${i === 0 && html` checked`}><span>${WORDS[k].asks}</span></label>`)}
</div></fieldset>
<label for="website">The company's website</label>
<div><input id="website" name="website" type="text" inputmode="url" autocapitalize="none" spellcheck="false" placeholder="acme.com" required aria-describedby="ask-say"><button class="btn" type="submit">Ask</button></div>
<p class="days" id="days-row" hidden><label for="days">How far to look back</label><select id="days" name="days">${[1, 3, DAYS.usual, 14, DAYS.most].map((d) => html`<option value="${d}"${d === DAYS.usual && html` selected`}>${d === 1 ? "1 day" : `${d} days`}</option>`)}</select></p>
<p id="ask-say" class="say" role="alert"></p>
</form>
<div id="result" class="result" aria-live="polite" hidden></div>
</div>
</div>
</section>

${n.packs.length > 0 && html`<section class="frame sec" aria-labelledby="buy">
<div class="two">
<div><h2 id="buy">Buy credit</h2><p>Paid once, no subscription, and it does not run out with time. You pay at Dodo Payments, tax is added there. Bought credit does not wait for the free daily searches.</p></div>
<div>
<p class="box" id="bought" role="status" hidden></p>
<ul class="packs">${n.packs.map((p) => html`<li><strong>${p.get}</strong><span>of credit</span><span>${p.enough}</span>${p.extra && html`<em>${p.extra} on us</em>`}<button type="button" class="btn" data-pack="${p.id}">Buy for ${p.pay}</button></li>`)}</ul>
<p class="say" id="buy-say" role="alert"></p>
${bought.some((b) => b.state !== "open") && html`<h3>What you bought</h3><ul class="bought">${bought.filter((b) => b.state !== "open").map((b) => html`<li><span>${day(b.created_at)}</span><span>${dollars(b.credit_usd)} of credit for ${dollars(b.price_usd)}</span>${b.state === "refunded" && html`<span>given back</span>`}</li>`)}</ul>`}
</div>
</div>
</section>`}

<section class="frame sec" aria-labelledby="keys-title">
<div class="two">
<div><h2 id="keys-title">Keys</h2><p>One for each program, so that you can delete one without stopping the others. Only here can you make a key or delete another one, not with a key. At most ${RULES.keysPerAccount}.</p></div>
<div>
<form id="make-key" class="form inline" novalidate>
<label for="key-name">Name of a new key</label>
<div><input id="key-name" name="name" type="text" maxlength="60" placeholder="My script" autocomplete="off" aria-describedby="key-say"><button class="btn" type="submit">Make a key</button></div>
<p id="key-say" class="say" role="alert"></p>
</form>
<div class="key-box" id="new-key" hidden><p id="key-label" tabindex="-1">Your new key. We cannot show it again, so copy it now.</p><div><output id="key" aria-labelledby="key-label"></output><button class="btn" type="button" id="copy-key">Copy the key</button></div></div>
<ul class="keys" id="keys">
${keys.map((k) => html`<li data-id="${k.id}"><strong>${k.name}</strong><code>ppl_live_…${k.last4}</code><span>since ${day(k.created_at)}</span><button type="button" class="link" data-delete aria-label="Delete the key ${k.name}">Delete</button></li>`)}
</ul>
<p class="none" id="no-keys"${keys.length > 0 && html` hidden`}>You have no key yet.</p>
</div>
</div>
</section>

<section class="frame sec" aria-labelledby="asked">
<h2 id="asked">Your last ${RULES.keepLogDays} days</h2>
<p class="under">The last 50 questions, times in UTC. We write down the website and the question, never what we found.</p>
<div class="scroll" tabindex="0" role="region" aria-labelledby="asked"><table><thead><tr><th scope="col">Website</th><th scope="col">Question</th><th scope="col">When</th><th scope="col">Answer</th><th scope="col" class="num">Cost</th></tr></thead><tbody id="rows">
${asked.map((q) => html`<tr><th scope="row">${q.website}</th><td>${WORDS[q.kind as KindName].short}</td><td class="when">${moment(q.asked_at)}</td><td>${q.found ? "Found" : "Nothing"}</td><td class="num">${dollars(q.charged_usd)}</td></tr>`)}
</tbody></table></div>
<p class="none" id="no-rows"${asked.length > 0 && html` hidden`}>Nothing yet. Ask above, or <a href="/docs">with your key</a>.</p>
</section>

<section class="frame sec" aria-labelledby="leave">
<div class="two">
<div><h2 id="leave">Delete my account</h2></div>
<div>
<p>Your address, keys, questions and credit are deleted at once and cannot come back. One thing stays: a scrambled fingerprint of your address, so that nobody gets the free credit twice. A new account with this address starts at $0. In the backup of our database the rest is still there for up to 30 days, and then gone too.</p>
<p class="act"><button type="button" class="btn ghost" id="delete-account">Delete my account</button></p>
<dialog id="sure" aria-labelledby="sure-title"><h2 id="sure-title">Delete everything?</h2><p>All your keys stop working at once, and ${html`<span id="sure-left">${dollars(me.credit_left_usd)}</span>`} of credit is lost, also credit you bought.</p><p class="say" id="sure-say" role="alert"></p><div class="act"><button type="button" class="btn bad" id="sure-yes">Yes, delete everything</button><button type="button" class="btn ghost" id="sure-no" autofocus>No, keep it</button></div></dialog>
</div>
</div>
</section>`,
  });
}
