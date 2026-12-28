import type { Ctx } from "../env";
import { html } from "../html";
import { numbers } from "../words";
import { forAgent, page, ways } from "./layout";

export function start(c: Ctx): Response {
  const n = numbers(c.env);
  return page(c, {
    title: "Get a key | Sumora Free API",
    description: `Type your e-mail address, type the code, copy the key. ${n.credit} of free credit, no card, no password.`,
    here: "/start",
    scripts: ["start.js"],
    body: html`
<section class="frame narrow">
<h1 id="title" tabindex="-1">Get your key</h1>
<p class="lede" id="lede">No password and no card. We send a code to your e-mail address, and you get ${n.credit} of credit for people, companies and signals. Have an account already? This is also how you sign in.</p>
<noscript><p class="box">This page needs JavaScript. You can also sign up from a terminal, <a href="/docs#key">as the docs show</a>.</p></noscript>

<form id="ask-code" class="form" novalidate>
<label for="email">Your e-mail address</label>
<input id="email" name="email" type="email" autocomplete="email" inputmode="email" required aria-describedby="email-say">
<p id="email-say" class="say" role="alert"></p>
<button class="btn" type="submit">Send me a code</button>
<p class="small">By going on you agree to the <a href="/terms">terms</a>: business use only, no spam, one account per person. What we keep stands in <a href="/privacy">privacy</a>.</p>
</form>

<form id="give-code" class="form" novalidate hidden>
<label for="code">The six digits from the mail</label>
<input id="code" name="code" class="code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="8" required aria-describedby="code-say">
<p id="code-say" class="say" role="alert"></p>
<button class="btn" type="submit">Show my key</button>
<p class="small">Nothing came? Look into the spam folder, or <button type="button" class="link" id="again">use another address or send it again</button>.</p>
</form>
</section>

<section class="frame narrow after" id="done" hidden>
<div class="key-box"><p id="key-label">Your key. We cannot show it again, so copy it now.</p><div><output id="key" aria-labelledby="key-label"></output><button class="btn" type="button" id="copy-key">Copy the key</button></div></div>
<h2>Let your agent set it up</h2>
<p>Paste this into Claude Code, Codex, Cursor or any other agent. It will ask you for the key.</p>
${forAgent(c.url.origin)}
<h2>Or ask your first question</h2>
<p>Pick a question and a program. Your key is already in it.</p>
${ways(c.url.origin)}
<p class="act"><a class="btn" href="/app">Go to your account</a><a class="link" href="/docs">Read the docs</a></p>
</section>`,
  });
}
