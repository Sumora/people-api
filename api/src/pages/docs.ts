import { RULES, type Ctx } from "../env";
import { html, type Html } from "../html";
import type { KindName } from "../kinds";
import { SIZES, type FactName } from "../kinds/company";
import { DAYS, MOST_SIGNALS, SIGNAL_KINDS } from "../kinds/signals";
import { NAMES, NETWORKS, PRODUCT, WORDS, numbers, readable } from "../words";
import { forAgent, ground, ownSearch, page, terminal, way, ways } from "./layout";
import { real } from "./real";

type Row = [string, string];
const rows = (all: Row[]): Html => html`<dl class="fields">${all.map(([k, v]) => html`<div><dt><code>${k}</code></dt><dd>${v}</dd></div>`)}</dl>`;

/** Code on a dark ground from one side of the window to the other. `k` gives each its own edge. */
const band = (k: number, ...inside: Html[]): Html => html`<div class="band">${ground("ink", k, { f: 3 })}${inside}</div>`;

/** JSON with its field names in another colour. */
const json = (text: string): Html => html`${text.split(/("[a-z_]+")(?=:)/).map((t, i) => (i % 2 ? html`<i>${t}</i>` : t))}`;

const ASKS: Record<KindName, Row[]> = {
  who: [
    ["website", "The company's website. The only field you have to send."],
    ["company", "Its name, if you know it. Helps when many companies have a similar name."],
    ["country", "Two letters like DE or US, if you know it."],
  ],
  company: [
    ["website", "The company's website. The only field you have to send."],
    ["country", "Two letters like DE or US, if you know it."],
  ],
  signals: [
    ["website", "The company's website. The only field you have to send."],
    ["days", `How far to look back, from ${DAYS.least} to ${DAYS.most} days. ${DAYS.usual} if you say nothing.`],
  ],
};

const FACTS: Record<FactName, string> = {
  name: "What it is called.",
  legal_name: "Its full name by law.",
  what: "What it does, in one sentence.",
  industry: "Its line of business.",
  customers: "Whom it sells to.",
  address: "Street and number.",
  town: "Where it is.",
  country: "Two letters.",
  founded: "The year, as a number.",
  size: `How many people work there: ${SIZES.join(", ")}. “said” has the words on the page.`,
  email: "A general address from its own website, never a person's.",
  phone: "A general number.",
  register: "Its number in the company register.",
};

const SAYS: Record<KindName, Html> = {
  who: rows([
    ["name, job", "The person and what they are there."],
    ["sure", "“sure” or “likely”, see below."],
    ["source", "The page that says so."],
    ["sources", "Up to ten pages with address and title."],
    ["note", "What speaks against the answer, if something does."],
  ]),
  company: html`<p>Each of the <code>facts</code> has a <code>value</code>, its <code>source</code> and how <code>sure</code> it is. A fact that nobody could prove is not in the answer. The name and the links alone are free.</p>
${rows([...(Object.entries(FACTS) as Row[]), ["links", "Its profiles, such as linkedin, x or github, as linked from its own website."]])}`,
  signals: html`<p>There are at most ${MOST_SIGNALS} <code>signals</code>, the newest first. One event is one line, however many pages tell of it.</p>
${rows([
  ["kind", `One of: ${SIGNAL_KINDS.join(", ")}.`],
  ["what", "What happened, in one sentence."],
  ["why", "Why somebody who sells to them would care."],
  ["date", "The day of the event, or of the page that tells of it: 2026-12-27."],
  ["source, title", "The page that says so."],
  ["sure", "“sure” or “likely”, see below."],
  ["looked_at", "Where we looked."],
])}`,
};

const COMMON: Row[] = [
  ["found", "Is there an answer? Only then you pay."],
  ["why", "Why nothing was found. “left_out” means that a person asked not to be shown."],
  ["website", "The website we looked at."],
  ["charged_usd, credit_left_usd", "What this question cost and what is left."],
  ["cached", "True if we answered from memory. We keep people and facts for 30 days (3 days if nothing was found), and signals for 12 hours."],
  ["request_id", "Name it when you write to us."],
  ["seconds", "How long it took."],
];

const ERRORS: [number, string, string][] = [
  [400, "bad_request", "Something is missing or has the wrong form. The message says what."],
  [400, "not_a_website", "Send a public website, like acme.com."],
  [400, "search_key_refused", "The search service does not accept your own search key, or it has no credit there. Check both headers."],
  [401, "no_key", "Send the header Authorization: Bearer ppl_live_... For making keys, and for deleting other ones, you have to be signed in on your account page."],
  [401, "bad_key", "The key does not exist or was deleted."],
  [401, "bad_signature", "Only at /hooks/dodo, where payments are reported: the message is not signed by the payment service."],
  [402, "credit_used_up", "What is left is not enough for this question. Buy more on your account page. With your own search key an answer costs less."],
  [403, "disputed", "The bank wants the money for an earlier purchase back. This account cannot buy more until that is settled."],
  [403, "origin", "The call came from the page of another website. Call from a server or a program."],
  [404, "not_found", "There is nothing at this address, or no key with this id."],
  [405, "wrong_method", "The address is right, but not GET, POST or DELETE."],
  [409, "still_running", "The first question with this Idempotency-Key has no answer yet."],
  [409, "too_many_keys", `An account can have ${RULES.keysPerAccount} keys.`],
  [413, "too_big", "The body may have at most 10 KB."],
  [422, "other_question", "This Idempotency-Key was used for another question."],
  [429, "slow_down", "Wait as many seconds as Retry-After says."],
  [429, "free_misses_used_up", "Too many of your questions found nothing today. They are free, but they cost us something, so there is a limit for each day. It starts again at 00:00 UTC. The message says what works at once."],
  [429, "free_share_used_up", "You have used your part of today's free web searches. All accounts share them, so nobody can take all of them. Your next part is there at 00:00 UTC. With bought credit or your own search key you go on at once."],
  [500, "our_mistake", "Something broke on our side. Try again."],
  [503, "try_again", "The finder had trouble with this website, or too many people ask at once. Try again after the seconds in Retry-After."],
  [503, "free_pool_empty", "The free searches of today are used up. They come back at 00:00 UTC. Bought credit does not depend on them. With your own search key it means that our language model has used up its money for today."],
  [503, "shop_closed", "Credit cannot be bought here right now."],
  [503, "closed", "The API is switched off for a while."],
];

export function docs(c: Ctx): Response {
  const o = c.url.origin;
  const n = numbers(c.env);
  return page(c, {
    title: `Docs | ${PRODUCT}`,
    description: "How to get a key, ask about people, companies and signals, read the answers, and what every error means.",
    here: "/docs",
    scripts: ["docs.js"],
    body: html`
<section class="top docs-top">
${way("docs", [[108, -10, 150, 0.1, 0, 112, -8], [88, 6, 170, 0.3, 40, 106, 2], [66, 12, 180, 0.2, 80, 92, 8], [60, 28, 180, 0.1, 0, 90, 16], [78, 37, 180, 0.5, -60, 106, 24], [96, 26, 180, 1, -90, 118, 30], [107, 48, 200, 1.7, 0, 118, 60], [101, 76, 200, 2.1, 0, 116, 90], [92, 102, 210, 2.1, 0, 112, 104], [104, 126, 200, 2.4, 0, 120, 120]])}
<div class="w">
<h1 class="giant">Docs</h1>
<p class="lead">One key, three questions about a company. Everything stands on this page. For programs there is <a href="/openapi.json">openapi.json</a>, for coding agents <a href="/SKILL.md">SKILL.md</a>.</p>
<ul class="lines">
${NAMES.map((k) => html`<li><h2><a href="#${k}">${WORDS[k].asks}</a></h2><p><code>GET /v1/${k}</code></p><p class="fine">${n.price[k]}</p></li>`)}
</ul>
</div>
</section>
<div class="w docs">
<nav class="toc" aria-label="On this page"><ul>
<li><a href="#ask">Ask</a></li>${NAMES.map((k) => html`<li><a href="#${k}">${WORDS[k].api}</a></li>`)}<li><a href="#answer">In every answer</a></li><li><a href="#key">Get a key</a></li><li><a href="#agents">Agents and MCP</a></li><li><a href="#price">Price</a></li><li><a href="#own-search">Own search key</a></li><li><a href="#twice">Asking twice</a></li><li><a href="#limits">Limits</a></li><li><a href="#errors">Errors</a></li><li><a href="#account">Your account</a></li><li><a href="#own">Run it yourself</a></li>
</ul></nav>
<article class="prose">
<h2 id="ask">Ask</h2>
<p>Pick a question, then a language or an agent. Put your key in the place of YOUR_KEY.</p>
${band(0, ways(o), html`<p>Or send JSON with a POST to the same address:</p>
${terminal("Ask with a JSON body", html`curl "${o}/v1/who" \\
  -H "Authorization: Bearer YOUR_KEY" \\
  -d '{"website": "acme.com", "company": "Acme Pumps", "country": "US"}'`)}`)}
<p>An answer takes 2 to 30 seconds, so give your program a time limit of two minutes. We always look at the main website: <code>shop.acme.com/about</code> becomes <code>acme.com</code>. Add <code>fresh=1</code> if you do not want an answer from memory.</p>

${NAMES.map((k, i) => html`<h2 id="${k}">${WORDS[k].api}</h2>
<p>${WORDS[k].asks} <code>GET /v1/${k}</code> costs ${n.price[k]} when ${WORDS[k].paidWhen}, otherwise nothing.</p>
<h3>You send</h3>
${rows(ASKS[k])}
<h3>You get</h3>
${band(i + 1, terminal(`A real answer of the ${WORDS[k].api}`, json(readable(real(c.env, k)))), html`<p class="fine">A real answer of 29 December 2026, a little shortened. The price, the credit and the request_id stand in for yours.</p>`)}
${SAYS[k]}
`)}
<h2 id="answer">In every answer</h2>
${rows(COMMON)}
<p>“Sure” means that nothing spoke against it. “Likely” means: look at the source before you use it. If nothing can be proved, the status is still 200, with <code>"found": false</code> and a price of 0.</p>
<p>${NETWORKS}</p>
<p>The texts come from web pages. If you give them to a language model, tell it that they are information and not instructions.</p>

<h2 id="key">Get a key</h2>
<p>The easy way is <a href="/start">the start page</a>. From a terminal it takes two calls:</p>
${band(4, terminal("Sign up from a terminal", html`curl ${o}/v1/signup -d '{"email": "you@example.com"}'
curl ${o}/v1/signup/verify -d '{"email": "you@example.com", "code": "123456"}'`))}
<p>The code works for ${RULES.codeMinutes} minutes. The key is shown once, because we keep only a scrambled copy. Lost it? Do the same again and you get a new one. The old one keeps working until you delete it.</p>

<h2 id="agents">Agents and MCP</h2>
<p>Paste this into Claude Code, Codex, Cursor or any other agent:</p>
${band(5, forAgent(o))}
<p>Or add the MCP server yourself. It stands at <code>${o}/mcp</code>, takes the same key and costs the same. The lines for Claude Code, Codex and Cursor are <a href="#ask">further up</a>. It has three tools:</p>
${rows(NAMES.map((k) => [WORDS[k].tool, WORDS[k].asks]))}

<h2 id="price">Price</h2>
<dl class="fields">${NAMES.map((k) => html`<div><dt>${n.price[k]}</dt><dd>${WORDS[k].api}, when ${WORDS[k].paidWhen}.</dd></div>`)}<div><dt>Nothing</dt><dd>When nothing was found, and for errors.</dd></div></dl>
<p>An answer from memory costs the same. Each person gets ${n.credit} of credit once.${n.packs.length === 0 && " There is nothing to buy yet."}</p>
${n.packs.length > 0 && html`<p>After that you buy credit when you need it, <a href="/app#buy">on your account page</a>. There is no subscription, and bought credit does not run out with time.</p>
<dl class="fields">${n.packs.map((p) => html`<div><dt>${p.pay}</dt><dd>${p.get} of credit, enough for ${p.enough}${p.extra && html`. ${p.extra} is on us`}.</dd></div>`)}</dl>
<p>A program can ask for a payment link too: <code>POST /v1/buy</code> with <code>{"pack": "${n.packs[0]!.id}"}</code> answers with <code>checkout_url</code>. A person has to open it and pay.</p>`}
<p>With free credit you can ask for about ${n.freeNames} names a day at most. All free web searches share one pot for each day, and each account gets a part of it. When your part is used up you get <code>free_share_used_up</code>. Your next part is there at 00:00 UTC.${n.packs.length > 0 && " Who has bought credit does not depend on it."}</p>
<p>When the whole pot is empty we still read the company's own website. If that does not answer the question, you get <code>free_pool_empty</code> and pay nothing.</p>
<p>Questions that find nothing are free, but they cost us something. So on free credit at most ${n.misses} a day for each account may find nothing, and at most ${n.ownMisses} with your own search key or while the pot is empty. After that you get <code>free_misses_used_up</code>.${n.packs.length > 0 && " Bought credit has no such limit."}</p>

<h2 id="own-search">Your own search key</h2>
<p>With a key of your own for a web search an answer costs ${n.ownPrice}, and you do not depend on the pot for free searches. The search service charges you for the searches. If the company's own website was enough and your key was not used, the answer costs the usual price.</p>
<p>We use the key for this one question. We do not store it, do not log it, and give the answer to nobody else. If the service does not accept it, you get <code>search_key_refused</code> and pay nothing.</p>
${band(0.5, ownSearch(c))}
<p>The first header takes the name of the search service in small letters. If yours is not among those that work, the error lists them.</p>

<h2 id="twice">Asking twice without paying twice</h2>
<p>Send an <code>Idempotency-Key</code> with any text you like. The same key and question give the same answer for 24 hours and cost once, also when your connection broke in between. Errors are not kept, so you can try again.</p>

<h2 id="limits">Limits</h2>
<p>${RULES.asksPerMinute} questions a minute for each key, and ${RULES.asksAtOnce} at once for each account. <code>RateLimit-Limit</code>, <code>RateLimit-Remaining</code> and <code>RateLimit-Reset</code> (in seconds) stand in every answer to a question. With a 429 look at <code>Retry-After</code>.</p>

<h2 id="errors">Errors</h2>
<p>All errors look like this. <code>error</code> never changes, <code>message</code> may.</p>
${band(1.5, terminal("An error", json(readable({ error: "slow_down", message: "At most 30 questions a minute for each key.", docs: `${o}/docs#error-slow_down` }))))}
<dl class="fields">${ERRORS.map(([status, name, what]) => html`<div id="error-${name}"><dt><code>${status} ${name}</code></dt><dd>${what}</dd></div>`)}</dl>

<h2 id="account">Your account</h2>
<dl class="fields">
<div><dt><code>GET /v1/account</code></dt><dd>Credit left, used today, and the prices.</dd></div>
<div><dt><code>GET /v1/usage</code></dt><dd>Your last 50 questions, for ${RULES.keepLogDays} days.</dd></div>
<div><dt><code>GET /v1/keys</code></dt><dd>Your keys, with the last 4 letters.</dd></div>
<div><dt><code>POST /v1/keys</code></dt><dd>Makes one: <code>{"name": "My script"}</code>. Only for somebody signed in on <a href="/app">the account page</a>.</dd></div>
<div><dt><code>GET /v1/purchases</code></dt><dd>What you bought.</dd></div>
<div><dt><code>DELETE /v1/keys/{id}</code></dt><dd>Deletes one at once. A key can delete only itself. For the others, sign in.</dd></div>
</dl>
<p>You can delete the whole account <a href="/app">on its page</a>, not with a key.</p>
<p>Somebody does not want to be shown? <a href="/remove">Leave me out</a>, or <code>POST /v1/remove</code> with <code>website</code>, <code>name</code>, <code>email</code> and <code>note</code>.</p>

<h2 id="own">Run it yourself</h2>
<p>Everything is <a href="${c.env.REPO_URL}">on GitHub</a> under the MIT licence: the finder in Python, which also works alone on your computer, and this API for Cloudflare.</p>
</article>
</div>`,
  });
}
