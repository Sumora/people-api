import type { Ctx } from "../env";
import { html } from "../html";
import { KINDS } from "../kinds";
import { NAMES, NETWORKS, PRODUCT, WORDS, numbers } from "../words";
import { board } from "./ask";
import { fold, forAgent, page } from "./layout";

/** On our own server HOME_URL sends people to trysumora.com instead. Whoever runs this themselves shows this page. */
export function home(c: Ctx): Response {
  const n = numbers(c.env);
  const o = c.url.origin;
  return page(c, {
    title: `${PRODUCT}: people, companies, signals and buyers, with proof`,
    description: "Give a company's website. Get who runs it, the facts about it and what happened there lately, or from your own website who has a reason to buy from you, each with the page that says so. One key, open source, free credit to start.",
    scripts: ["home.js"],
    body: html`
<section class="top">
<div class="w">
<h1>Find out who runs any company</h1>
<p class="sub">Type a website. You get the answer and the page that proves it.</p>
${board(c, { to: "/try", help: html`A few questions a day are free, without an account.` })}
</div>
</section>

<section class="sec" id="questions" aria-labelledby="three">
<div class="w">
<h2 id="three">One key, four questions</h2>
<ul class="three">
${NAMES.map((k) => html`<li><h3><a href="/docs#${k}">${WORDS[k].asks}</a></h3><p>${WORDS[k].brief}</p><p>${n.price[k]}${KINDS[k].most && " for each company"}</p></li>`)}
</ul>
<p class="act"><a class="btn" href="/start">Get a free key</a><span>${n.enough} free, no card</span></p>
</div>
</section>

<section class="sec" aria-labelledby="price">
<div class="w">
<h2 id="price">You pay for answers only</h2>
<p class="sub">Each person gets ${n.credit} of credit once.${n.packs.length > 0 && " After that you buy credit when you need it. There is no subscription. Prices are without tax."}</p>
<dl class="fields">
${NAMES.map((k) => html`<div><dt>${n.price[k]}</dt><dd>${WORDS[k].api}, ${WORDS[k].paid}</dd></div>`)}
<div><dt>${n.ownPrice}</dt><dd>With your own search key, when it paid for the search. From the Buyers API each company costs that</dd></div>
<div><dt>Free</dt><dd>Nothing found, on free credit up to ${n.misses} times a day, and every error</dd></div>
${n.packs.map((p) => html`<div><dt>${p.pay}</dt><dd>${p.get} of credit${p.extra && `, ${p.extra} on us`}: ${p.enough}</dd></div>`)}
</dl>
</div>
</section>

<section class="sec">
<div class="w folds">
${fold("How much is free?", html`<p>${n.credit} of credit for each person, enough for ${n.enough}. With free credit you can ask for about ${n.freeNames} names a day at most, because all people share one daily pot for the web searches${n.packs.length > 0 && ". Bought credit does not depend on it"}. It fills up at 00:00 UTC.</p>`)}
${fold("What does it not do?", html`<p>It gives you no private e-mail addresses or phone numbers and no lists of people. ${NETWORKS}</p>
<p>It is wrong now and then. That is why every answer comes with its source and says how sure it is, and why we <a href="https://trysumora.com/benchmark">test it in public</a>.</p>`)}
${fold("I am the person in an answer. Can I be left out?", html`<p>Yes. <a href="/remove">We take you out at once</a>.</p>`)}
${fold("Is it open source?", html`<p>Yes. The finder, this API and these pages are <a href="${c.env.REPO_URL}">on GitHub</a> under the MIT licence. Run it on your own account, with your own keys, for as many questions as you like.</p>`)}
${fold("Can my coding agent use it?", html`<p>Yes. Add <code>${o}/mcp</code> in Claude, ChatGPT, Cursor or another app and <a href="/docs#agents">sign in there</a>. Or paste this into Claude Code, Codex, Cursor or any other agent:</p>
${forAgent(o)}`)}
</div>
</section>`,
  });
}
