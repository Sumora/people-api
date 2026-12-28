import type { Ctx } from "../env";
import { html, type Html } from "../html";
import type { KindName } from "../kinds";
import { NAMES, NETWORKS, PRODUCT, WORDS, numbers } from "../words";
import { forAgent, page, terminal } from "./layout";

const proof = (how: "Sure" | "Likely", where: string) => html`<span class="proof"><b class="${how.toLowerCase()}">${how}</b>${where}</span>`;

const REAL = "The answer about trysumora.com";
/** What each question gives back, as a person would read it: our own company, and for signals one that is made up. */
const SHOWN: Record<KindName, Html> = {
  who: html`<p class="tag">${REAL}</p><p class="big">Devansh Ranjan</p><p>Co-Founder and CEO</p>${proof("Sure", "trysumora.com")}`,
  company: html`<p class="tag">${REAL}</p><ul>
<li><p>Sells an AI outreach agent for LinkedIn and Instagram that finds companies and writes messages</p>${proof("Sure", "trysumora.com")}</li>
<li><p>Industry: Software</p>${proof("Sure", "trysumora.com")}</li>
<li><p>Sells to: Founders, agencies and small sales teams</p>${proof("Sure", "trysumora.com")}</li>
</ul>`,
  signals: html`<p class="tag">Example, made up</p><ul>
<li><p>Opened a second office, in Denver</p><p class="why">A new office needs equipment, services and people.</p>${proof("Sure", "acme.com/news/denver")}</li>
<li><p>Looks for five engineers</p><p class="why">A growing team buys tools.</p>${proof("Sure", "acme.com/jobs")}</li>
</ul>`,
};

export function home(c: Ctx): Response {
  const n = numbers(c.env);
  const o = c.url.origin;
  return page(c, {
    title: `${PRODUCT}: people, companies and signals, with proof`,
    description: "Give a company's website. Get who runs it, the facts about it and what happened there lately, each with the page that says so. One key, open source, free credit to start.",
    scripts: ["docs.js"],
    body: html`
<section class="frame hero">
<div>
<h1>People, companies and signals, with proof</h1>
<p class="lede">Give a company's website. Get who runs it, what kind of company it is, and what happened there lately. Each answer comes with the page that says so.</p>
<p class="act"><a class="btn" href="/start">Get a free key</a><a class="link" href="/docs">Read the docs</a></p>
<p class="small">${n.credit} of credit for each person, enough for ${n.enough}. No card.</p>
</div>
<div class="handover">
<h2>Let your agent set it up</h2>
<p>Paste this into Claude Code, Codex, Cursor or any other agent.</p>
${forAgent(o)}
<p class="small">Or ask by hand:</p>
${terminal("A question with curl", html`curl -H "Authorization: Bearer YOUR_KEY" \\
  "${o}/v1/who?website=acme.com"`)}
</div>
</section>

<section class="frame sec" aria-labelledby="three">
<h2 id="three">One key, three APIs</h2>
<ul class="cards">
${NAMES.map((k) => html`<li>
<h3>${WORDS[k].api}</h3>
<p class="asks">${WORDS[k].asks}</p>
<p>${WORDS[k].gives}</p>
<div class="shown">${SHOWN[k]}</div>
<p class="foot-line"><strong>${n.price[k]}</strong><a href="/docs#${k}" aria-label="${WORDS[k].api} in the docs">See the docs</a></p>
</li>`)}
</ul>
</section>

<section class="frame sec two" aria-labelledby="why">
<h2 id="why">What makes it different</h2>
<dl class="points">
<div><dt>A link for each fact</dt><dd>Every name, fact and event has the address of the page that says so. What no page proves is left out, not guessed.</dd></div>
<div><dt>It says how sure it is</dt><dd>“Sure” means that nothing spoke against it. “Likely” means that you should look at the page first.</dd></div>
<div><dt>Nothing found is free</dt><dd>You pay for answers. If nothing can be proved, you get the reason and pay nothing. Errors are free too.</dd></div>
<div><dt>Open source</dt><dd>All of it is on GitHub under the MIT licence. You can read how an answer is made, change it, and run it yourself.</dd></div>
<div><dt>Bring your own search key</dt><dd>When an answer needed a web search and your key paid for it, it costs ${n.ownPrice}.</dd></div>
</dl>
</section>

<section class="frame sec" aria-labelledby="price">
<h2 id="price">You pay for answers only</h2>
<dl class="prices">
${NAMES.map((k) => html`<div><dt>${n.price[k]}</dt><dd><strong>${WORDS[k].api}</strong> When ${WORDS[k].paidWhen}.</dd></div>`)}
<div><dt>Nothing</dt><dd><strong>Nothing found, or something breaks</strong> On free credit up to ${n.misses} questions a day may find nothing, with your own search key up to ${n.ownMisses}.</dd></div>
<div><dt>${n.ownPrice}</dt><dd><strong>An answer that your own search key paid the search for</strong> If the company's own website was enough, it costs the usual price.</dd></div>
</dl>
${n.packs.length > 0 && html`<h3>When the free credit is gone</h3>
<ul class="packs">${n.packs.map((p) => html`<li><strong>${p.pay}</strong><span>${p.get} of credit</span><span>${p.enough}</span>${p.extra && html`<em>${p.extra} on us</em>`}</li>`)}</ul>
<p class="note">You buy when you need it. There is no subscription, and bought credit does not run out with time. Prices are without tax.</p>`}
<p class="note">With free credit you can ask for about ${n.freeNames} names a day at most, because all people share one daily pot for the web searches${n.packs.length > 0 && ". Bought credit does not depend on it"}. When the pot is empty, the API still reads the company's own website. It fills up at 00:00 UTC.</p>
</section>

<section class="frame sec two" aria-labelledby="not">
<h2 id="not">What it does not do</h2>
<div>
<p>It gives you no private e-mail addresses or phone numbers and no lists of people. The Company API knows only the general address that a company shows on its own website.</p>
<p>${NETWORKS}</p>
<p>It is wrong now and then. That is why every answer comes with its source, and why we test it in public. <a href="https://trysumora.com/people-api">See the test results.</a></p>
<p>If you are the person in an answer and do not want to be, <a href="/remove">we take you out at once</a>.</p>
</div>
</section>

<section class="dark">
<div class="frame two">
<h2>All of it is open</h2>
<div>
<p>The finder, this API and these pages are on GitHub under the MIT licence. Run it on your own account, with your own keys, for as many questions as you like.</p>
<p>If it gets a company wrong, open an issue with the website. If you know how to make it better, open a pull request.</p>
<p class="act"><a class="btn paper" href="${c.env.REPO_URL}">Open it on GitHub</a><a class="link" href="/docs#agents">Use it in Claude Code, Codex or Cursor</a></p>
</div>
</div>
</section>`,
  });
}
