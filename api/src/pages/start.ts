import type { Ctx } from "../env";
import { html } from "../html";
import { NAMES, WORDS, numbers } from "../words";
import { forAgent, page, ways } from "./layout";
import { signInForms } from "./signin";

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
${signInForms(c, "Show my key")}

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
<p class="fine">Only for Claude, ChatGPT or Cursor? You need no key: <a href="/docs#agents">add our address there and sign in</a>.</p>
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
