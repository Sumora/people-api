import type { Ctx } from "../env";
import { html } from "../html";
import { NAMES, NETWORKS, PRODUCT, WORDS, numbers } from "../words";
import { board } from "./ask";
import { ARROW, forAgent, ground, page, way } from "./layout";

/** On our own server HOME_URL sends people to trysumora.com instead. Whoever runs this themselves shows this page. */
export function home(c: Ctx): Response {
  const n = numbers(c.env);
  const o = c.url.origin;
  return page(c, {
    title: `${PRODUCT}: people, companies and signals, with proof`,
    description: "Give a company's website. Get who runs it, the facts about it and what happened there lately, each with the page that says so. One key, open source, free credit to start.",
    scripts: ["home.js"],
    body: html`
<section class="top">
${way("top", [[63, -6, 150, 0.1, 0, 70, -4], [84, 11, 170, 0.35, 60, 96, 6], [97, 34, 190, 0.9, 90, 108, 22], [82, 52, 180, 1.3, 30, 112, 40], [71, 37, 150, 1.7, -60, 114, 52], [86, 27, 150, 2, -120, 112, 62], [101, 62, 200, 2.35, 0, 104, 80], [88, 92, 220, 2.2, 40, 84, 96], [70, 116, 240, 2, 40, 50, 112]])}
<div class="w">
<h1 class="lead">Type a website. See who runs it. The person in charge, the facts and the news of a company. Each answer comes with the page that says so.</h1>
${board(c, { to: "/try", help: html`No account needed for a few questions a day.` })}
<p class="act"><a class="btn" href="/start">Get your free key ${ARROW}</a><span>${n.credit} of credit is ${n.enough}. No card.</span></p>
</div>
</section>

<section class="sec" id="questions" aria-labelledby="three">
<div class="w">
<h2 class="h2" id="three" data-wet>One key, three questions</h2>
<ul class="lines">
${NAMES.map((k) => html`<li><h3><a href="/docs#${k}">${WORDS[k].asks}</a></h3><p>${WORDS[k].gives}</p><p class="fine">${WORDS[k].api}, ${n.price[k]}</p></li>`)}
</ul>
</div>
</section>

<section class="sec sun" aria-labelledby="price">
${ground("sun", 0)}
<div class="w">
<h2 class="h2" id="price" data-wet>You pay for answers only</h2>
<p class="sub">Each person gets ${n.credit} of credit once, enough for ${n.enough}.${n.packs.length > 0 && " After that you buy credit when you need it. There is no subscription, and bought credit does not run out with time. Prices are without tax."}</p>
<p class="sub">With free credit you can ask for about ${n.freeNames} names a day at most, because all people share one daily pot for the web searches${n.packs.length > 0 && ". Bought credit does not depend on it"}. It fills up at 00:00 UTC.</p>
<dl class="pairs">
${NAMES.map((k) => html`<div><dt>${WORDS[k].api}, when ${WORDS[k].paidWhen}</dt><dd>${n.price[k]}</dd></div>`)}
<div><dt>With your own search key, when it paid for the search</dt><dd>${n.ownPrice}</dd></div>
<div><dt>Nothing found, on free credit up to ${n.misses} times a day, and every error</dt><dd>free</dd></div>
${n.packs.map((p) => html`<div><dt>${p.get} of credit${p.extra && `, ${p.extra} on us`}: ${p.enough}</dt><dd>${p.pay}</dd></div>`)}
</dl>
</div>
</section>

<section class="sec" aria-labelledby="not">
<div class="w two">
<h2 class="h2" id="not" data-wet>What it does not do</h2>
<div class="read">
<p>It gives you no private e-mail addresses or phone numbers and no lists of people. ${NETWORKS}</p>
<p>It is wrong now and then. That is why every answer comes with its source and says how sure it is, and why we <a href="https://trysumora.com/benchmark">test it in public</a>.</p>
<p>If you are the person in an answer and do not want to be, <a href="/remove">we take you out at once</a>.</p>
</div>
</div>
</section>

<section class="sec ink">
${ground("ink", 1)}
<div class="w">
<h2 class="h2" data-wet>All of it is open</h2>
<p class="sub">The finder, this API and these pages are on GitHub under the MIT licence. Run it on your own account, with your own keys, for as many questions as you like.</p>
<p class="act"><a class="btn" href="${c.env.REPO_URL}">Open it on GitHub ${ARROW}</a><a class="link" href="/docs#agents">Use it in Claude Code, Codex or Cursor</a></p>
<h3 class="h3">Or tell your coding agent</h3>
${forAgent(o)}
</div>
</section>`,
  });
}
