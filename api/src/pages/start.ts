import type { Ctx } from "../env";
import { html } from "../html";
import { NAMES, WORDS, numbers } from "../words";
import { ARROW, forAgent, gap, go, ground, page, way, ways } from "./layout";

export function start(c: Ctx): Response {
  const n = numbers(c.env);
  return page(c, {
    title: "Get a key | Sumora Free API",
    description: `Type your e-mail address, type the code, copy the key. ${n.credit} of free credit, no card, no password.`,
    here: "/start",
    scripts: ["start.js"],
    body: html`
<section class="top start" id="top">
<div class="fill" id="way-ask">${way("ask", [[60, -7, 150, 0.1, 0, 66, -3], [82, 8, 170, 0.3, 60, 98, 5], [97, 32, 190, 0.85, 90, 110, 18], [84, 52, 180, 1.3, 30, 114, 40], [73, 38, 150, 1.7, -60, 114, 60], [87, 26, 150, 2, -120, 116, 74], [102, 58, 200, 2.3, 0, 110, 92], [90, 92, 220, 2.1, 40, 78, 104], [62, 104, 230, 2, 40, 34, 108], [26, 108, 200, 2.1, 0, -30, 113]])}</div>
<div class="fill" id="way-give" hidden>${way("give", [[74, -8, 150, 0.1, 0, 74, -4], [91, 12, 170, 0.4, 60, 104, 8], [95, 44, 190, 0.95, 90, 112, 30], [76, 50, 170, 1.4, 30, 112, 52], [72, 26, 150, 1.9, -60, 108, 66], [92, 30, 160, 2.2, -120, 104, 76], [101, 72, 200, 2.5, 0, 110, 92], [78, 100, 220, 2.1, 40, 72, 106], [30, 108, 200, 2, 0, -30, 114]])}</div>
<div class="fill" id="way-got" hidden>${way("got", [[70, -8, 150, 0.1, 0, 74, -4], [88, 4, 160, 0.3, 40, 104, 6], [103, 30, 180, 0.2, 60, 116, 40], [98, 70, 200, 0.1, 20, 108, 84], [64, 84, 210, 0.1, 0, 70, 97], [30, 92, 210, 0.15, 0, 20, 101], [6, 112, 200, 0.1, 0, 0, 109]])}</div>
<div class="w">
<ol class="steps words" id="steps"><li aria-current="step">Address</li><li>Code</li><li>Key</li></ol>
<p class="lead" id="lede">We send a code to your e-mail address. No password and no card. Have an account already? This is also how you sign in.</p>
<noscript><p class="lead">This page needs JavaScript. You can also sign up from a terminal, <a href="/docs#key">as the docs show</a>.</p></noscript>
<h1 id="title" tabindex="-1">A free key for</h1>

<form id="ask-code" novalidate>
<div class="say-it"><label class="sr" for="email">Your e-mail address</label>
<span class="say-row">${gap(html`<input id="email" name="email" type="email" size="1" autocomplete="email" inputmode="email" autocapitalize="none" spellcheck="false" placeholder="you@example.com" required aria-describedby="email-say email-help">`, "you@example.com")}${go("Send me a code")}</span></div>
<p id="email-say" class="say" role="alert"></p>
<p class="help" id="email-help">By going on you agree to the <a href="/terms">terms</a>: business use only, no spam, one account per person. What we keep stands in <a href="/privacy">privacy</a>.</p>
</form>

<form id="give-code" novalidate hidden>
<div class="say-it"><label class="sr" for="code">The six digits from the mail</label>
<span class="say-row digits">${gap(html`<input id="code" name="code" type="text" size="1" inputmode="numeric" autocomplete="one-time-code" maxlength="8" placeholder="000000" required aria-describedby="code-say code-help">`, "000000")}${go("Show my key")}</span></div>
<p id="code-say" class="say" role="alert"></p>
<p class="help" id="code-help">After the sixth digit it goes on by itself. Nothing came? Look into the spam folder, or <button type="button" class="link" id="again">use another address or send it again</button>.</p>
</form>

<div id="got" class="got" hidden>
<output class="key" id="key" aria-labelledby="key-label"></output>
<p class="act"><button class="btn l" type="button" id="copy-key">Copy the key</button><span id="key-label">Your key. We cannot show it again, so copy it now.</span></p>
</div>
</div>
</section>

<section class="sec" id="gets" aria-labelledby="gets-title">
<div class="w">
<h2 class="h2" id="gets-title" data-wet>${n.credit} of credit, enough for ${n.enough}</h2>
<ul class="lines">
${NAMES.map((k) => html`<li><h3><a href="/docs#${k}">${WORDS[k].asks}</a></h3><p>${WORDS[k].gives}</p></li>`)}
</ul>
</div>
</section>

<section class="sec ink" id="done" hidden>
${ground("ink", 1)}
<div class="w">
<h2 class="h2">Your first question, ready to paste</h2>
<p class="sub">Pick a program and a question. Your key is already in it.</p>
${ways(c.url.origin)}
<h3 class="h3">Or let your agent set it up</h3>
<p class="sub">Paste this into Claude Code, Codex, Cursor or any other agent. It will ask you for the key.</p>
${forAgent(c.url.origin)}
<p class="act"><a class="btn" href="/app">Go to your account ${ARROW}</a><a class="link" href="/docs">Read the docs</a></p>
</div>
</section>`,
  });
}
