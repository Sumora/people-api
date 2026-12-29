import type { Ctx } from "../env";
import { html } from "../html";
import { NAMES, WORDS, numbers } from "../words";
import { forAgent, page, pill, ways } from "./layout";

export function start(c: Ctx): Response {
  const n = numbers(c.env);
  return page(c, {
    title: "Get a key | Sumora Free API",
    description: `Type your e-mail address, type the code, copy the key. ${n.credit} of free credit, no card, no password.`,
    here: "/start",
    scripts: ["start.js"],
    body: html`
<section class="top" id="top">
<div class="w">
<h1 id="title" tabindex="-1">Get a free key</h1>
<p class="sub" id="lede">${n.enough[0]!.toUpperCase()}${n.enough.slice(1)}, free. No card and no password.</p>
<noscript><p class="sub">This page needs JavaScript. You can also sign up from a terminal, <a href="/docs#key">as the docs show</a>.</p></noscript>

<form id="ask-code" novalidate>
<label class="sr" for="email">Your e-mail address</label>
${pill(html`<input id="email" name="email" type="email" autocomplete="email" inputmode="email" autocapitalize="none" spellcheck="false" placeholder="you@example.com" required aria-describedby="email-say email-help">`, "Send me a code")}
<p id="email-say" class="say" role="alert"></p>
<p class="fine" id="email-help">Have an account? This signs you in too.<br>By going on you agree to the <a href="/terms">terms</a>: business use only, no spam, one account per person. See also <a href="/privacy">privacy</a>.</p>
</form>

<form id="give-code" novalidate hidden>
<label class="sr" for="code">The six digits from the mail</label>
${pill(html`<input id="code" class="digits" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="8" placeholder="000000" required aria-describedby="code-say code-help">`, "Show my key")}
<p id="code-say" class="say" role="alert"></p>
<p class="fine" id="code-help">Nothing came? Look into the spam folder, or <button type="button" class="link" id="again">send it again</button>.</p>
</form>

<div id="got" class="got" hidden>
<output class="key" id="key" aria-labelledby="key-label"></output>
<p class="act"><button class="btn" type="button" id="copy-key">Copy the key</button></p>
<p class="fine" id="key-label">Copy it now. We cannot show it again.</p>
</div>
</div>
</section>

<section class="sec" id="gets" aria-labelledby="gets-title">
<div class="w">
<h2 id="gets-title">One key, three questions</h2>
<ul class="three">
${NAMES.map((k) => html`<li><h3><a href="/docs#${k}">${WORDS[k].asks}</a></h3><p>${WORDS[k].brief}</p></li>`)}
</ul>
</div>
</section>

<section class="sec" id="done" hidden>
<div class="w">
<h2>Ask your first question</h2>
<p class="sub">Copy this. Your key is already in it.</p>
${ways(c.url.origin)}
<h2 class="m">Or let your agent set it up</h2>
<p class="sub">Paste this into Claude Code, Codex, Cursor or any other agent. It will ask you for the key.</p>
${forAgent(c.url.origin)}
<p class="act"><a class="btn" href="/app">Go to your account</a><a class="link" href="/docs">Read the docs</a></p>
</div>
</section>`,
  });
}
