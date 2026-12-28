import type { Ctx } from "../env";
import { html } from "../html";
import { numbers } from "../words";
import { ARROW, field, forAgent, keyWall, page, snippets, terminal, ways } from "./layout";

export function start(c: Ctx): Response {
  const n = numbers(c.env);
  return page(c, {
    title: "Get a key | Sumora Free API",
    description: `Type your e-mail address, type the code, copy the key. ${n.credit} of free credit, no card, no password.`,
    here: "/start",
    scripts: ["start.js"],
    body: html`
<section class="night">
<div class="wrap mid">
<h1 id="title" tabindex="-1">Get your free key</h1>
<p class="lede" id="lede">We send a code to your e-mail address. No password and no card. Have an account already? This is also how you sign in.</p>
<noscript><p class="box">This page needs JavaScript. You can also sign up from a terminal, <a href="/docs#key">as the docs show</a>.</p></noscript>

<div class="case start">
<div class="rail">
<ol class="steps" id="steps"><li aria-current="step"><i class="lamp"></i>Address</li><li><i class="lamp"></i>Code</li><li><i class="lamp"></i>Key</li></ol>
<p>${n.credit} of credit, enough for ${n.enough}</p>
</div>
${keyWall(html`<output id="key" aria-labelledby="key-label" hidden></output>`)}

<form id="ask-code" novalidate>
<label for="email">Your e-mail address</label>
<div class="line">${field("f-mail", html`<input id="email" name="email" type="email" autocomplete="email" inputmode="email" autocapitalize="none" spellcheck="false" placeholder="you@example.com" required aria-describedby="email-say">`)}<button class="go" type="submit">Send me a code ${ARROW}</button></div>
<p id="email-say" class="say" role="alert"></p>
<p class="small">By going on you agree to the <a href="/terms">terms</a>: business use only, no spam, one account per person. What we keep stands in <a href="/privacy">privacy</a>.</p>
</form>

<form id="give-code" novalidate hidden>
<label for="code">The six digits from the mail</label>
<div class="line digits">${field("f-code", html`<input id="code" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="8" required aria-describedby="code-say code-help">`)}<button class="go" type="submit">Show my key ${ARROW}</button></div>
<p id="code-say" class="say" role="alert"></p>
<p class="small" id="code-help">After the sixth digit it goes on by itself. Nothing came? Look into the spam folder, or <button type="button" class="link" id="again">use another address or send it again</button>.</p>
</form>

<div id="got" hidden>
<div class="take"><button class="go" type="button" id="copy-key">Copy the key</button><p id="key-label">Your key. We cannot show it again, so copy it now.</p></div>
<h2>Your first question, ready to paste</h2>
${terminal("Your first question", snippets(c.url.origin)[0]!.code)}
</div>
</div>
</div>
</section>

<section class="paper" id="done" hidden>
<div class="wrap two">
<div>
<h2>Let your agent set it up</h2>
<p>Paste this into Claude Code, Codex, Cursor or any other agent. It will ask you for the key.</p>
${forAgent(c.url.origin)}
<p class="act"><a class="btn ink" href="/app">Go to your account ${ARROW}</a><a class="link" href="/docs">Read the docs</a></p>
</div>
<div>
<h2>Or put it into your code</h2>
<p>Pick a program and a question. Your key is already in it.</p>
${ways(c.url.origin)}
</div>
</div>
</section>`,
  });
}
