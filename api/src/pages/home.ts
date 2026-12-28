import type { Ctx } from "../env";
import { html } from "../html";
import { NAMES, NETWORKS, PRODUCT, WORDS, numbers } from "../words";
import { board } from "./ask";
import { ARROW, page } from "./layout";

/** On our own server HOME_URL sends people to trysumora.com instead. Whoever runs this themselves shows this page. */
export function home(c: Ctx): Response {
  const n = numbers(c.env);
  const o = c.url.origin;
  return page(c, {
    title: `${PRODUCT}: people, companies and signals, with proof`,
    description: "Give a company's website. Get who runs it, the facts about it and what happened there lately, each with the page that says so. One key, open source, free credit to start.",
    scripts: ["home.js"],
    body: html`
<section class="night">
<div class="wrap">
<h1>Type a website. See who runs it.</h1>
<p class="lede">The person in charge, the facts and the news of a company. Each answer comes with the page that says so.</p>
${board(c, {
  to: "/try",
  grid: "w-home",
  lines: html`${NAMES.map((k) => html`<p data-k="2" data-most="2">${WORDS[k].asks}</p><p data-on="wide" data-st="dim"><span>GET /v1/${k}?website=acme.com</span><span data-end>${n.price[k]}</span></p><p data-on="phone" data-st="dim"><span>${WORDS[k].api}</span><span data-end>${n.price[k]}</span></p>`)}`,
  help: html`No account needed for a few questions a day.`,
})}
<div class="after-case">
<a class="btn" href="/start">Get your free key ${ARROW}</a>
<p>${n.credit} of credit is ${n.enough}. No card.</p>
<div class="says" data-copy><span>Or tell your coding agent</span><pre tabindex="0" aria-label="A line for your agent"><code>Read ${o}/llms.txt and set it up for me</code></pre></div>
</div>
</div>
</section>

<section class="paper" id="questions" aria-labelledby="three">
<div class="wrap">
<h2 id="three">One key, three questions</h2>
<ul class="three">
${NAMES.map((k) => html`<li><p class="api"><b>${WORDS[k].api}</b> ${n.price[k]}</p><h3>${WORDS[k].asks}</h3><p>${WORDS[k].gives}</p><p class="more"><a href="/docs#${k}" aria-label="${WORDS[k].api} in the docs">See the docs</a></p></li>`)}
</ul>
</div>
</section>

<section class="paper" aria-labelledby="price">
<div class="wrap two">
<div>
<h2 id="price">You pay for answers only</h2>
<p>Each person gets ${n.credit} of credit once, enough for ${n.enough}.${n.packs.length > 0 && " After that you buy credit when you need it. There is no subscription, and bought credit does not run out with time. Prices are without tax."}</p>
<p>With free credit you can ask for about ${n.freeNames} names a day at most, because all people share one daily pot for the web searches${n.packs.length > 0 && ". Bought credit does not depend on it"}. It fills up at 00:00 UTC.</p>
</div>
<div>
<dl class="prices">
${NAMES.map((k) => html`<div><dt>${WORDS[k].api} <span>when ${WORDS[k].paidWhen}</span></dt><dd>${n.price[k]}</dd></div>`)}
<div><dt>With your own search key <span>when it paid for the search</span></dt><dd>${n.ownPrice}</dd></div>
<div><dt>Nothing found <span>on free credit up to ${n.misses} times a day, and every error</span></dt><dd>free</dd></div>
</dl>
${n.packs.length > 0 && html`<ul class="packs">${n.packs.map((p) => html`<li><b>${p.pay}</b><span>${p.get} of credit${p.extra && `, ${p.extra} on us`}</span><span>${p.enough}</span></li>`)}</ul>`}
</div>
</div>
</section>

<section class="paper" aria-labelledby="not">
<div class="wrap two">
<h2 id="not">What it does not do</h2>
<div>
<p>It gives you no private e-mail addresses or phone numbers and no lists of people. ${NETWORKS}</p>
<p>It is wrong now and then. That is why every answer comes with its source and says how sure it is, and why we <a href="https://trysumora.com/benchmark">test it in public</a>.</p>
<p>If you are the person in an answer and do not want to be, <a href="/remove">we take you out at once</a>.</p>
</div>
</div>
</section>

<section class="night">
<div class="wrap two">
<h2>All of it is open</h2>
<div>
<p>The finder, this API and these pages are on GitHub under the MIT licence. Run it on your own account, with your own keys, for as many questions as you like.</p>
<p class="act"><a class="btn" href="${c.env.REPO_URL}">Open it on GitHub</a><a class="link" href="/docs#agents">Use it in Claude Code, Codex or Cursor</a></p>
</div>
</div>
</section>`,
  });
}
