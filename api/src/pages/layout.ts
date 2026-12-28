import { providers, type Ctx } from "../env";
import type { ApiError } from "../http";
import { Html, html } from "../html";
import { NAMES, PRODUCT, WORDS } from "../words";

export interface Page {
  title: string;
  description?: string;
  /** Which entry of the menu is this? */
  here?: string;
  body: Html;
  scripts?: string[];
  /** Not for search engines and not for shared copies. */
  own?: boolean;
  status?: number;
}

/** Sumora's own sign, and the picture in share.png. They are not under the MIT licence: if you run this for others, put yours here. */
const LOGO = html`<img src="/static/logo.png" alt="" width="24" height="24">`;

const HOME = "https://trysumora.com";
const TEST = `${HOME}/benchmark`;
const FOOT = (c: Ctx): [string, [string, string][]][] => [
  ["The API", [["/start", "Get a free key"], ["/app", "Your account"], ["/docs", "Docs"], ["/openapi.json", "OpenAPI file"], ["/llms.txt", "For agents"]]],
  ["Open source", [[c.env.REPO_URL, "The API, MIT licence"], [TEST, "The benchmark"], ["https://github.com/Sumora/whorunsit", "The free command line tool"]]],
  ["Good to know", [["/terms", "Terms"], ["/privacy", "Privacy"], ["/remove", "Leave me out"]]],
  ["Sumora", [[HOME, "The outreach agent"], [`${HOME}/about`, "About us"], [`${HOME}/contact`, "Contact"]]],
];

export function page(c: Ctx, p: Page): Response {
  const link = (href: string, text: string) => html`<a href="${href}"${p.here === href ? html` aria-current="page"` : ""}>${text}</a>`;
  const o = c.url.origin;
  const doc = html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${p.title}</title>
${p.description && html`<meta name="description" content="${p.description}">`}
${p.own ? html`<meta name="robots" content="noindex">` : html`<link rel="canonical" href="${o}${c.url.pathname}">
<meta property="og:type" content="website"><meta property="og:site_name" content="${PRODUCT}"><meta property="og:url" content="${o}${c.url.pathname}">
<meta property="og:title" content="${p.title}"><meta property="og:description" content="${p.description}">
<meta property="og:image" content="${o}/static/share.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="A board of flaps: a website, the name of the person who runs it, and the pages that say so">
<meta name="twitter:card" content="summary_large_image">`}
<meta name="theme-color" content="#1c1710">
<link rel="icon" href="/static/logo.png" type="image/png">
<link rel="apple-touch-icon" href="/static/touch.png">
${["Geist-Variable", "GeistSerif-Regular"].map((f) => html`<link rel="preload" href="/static/fonts/${f}.woff2" as="font" type="font/woff2" crossorigin>`)}
<link rel="stylesheet" href="/static/style.css">
${(p.scripts ?? []).map((s) => html`<script type="module" src="/static/${s}"></script>`)}
</head>
<body>
<a class="skip" href="#main">Skip to the content</a>
<header class="bar">
<a class="brand" href="/">${LOGO}<span>Sumora <b>Free API</b></span></a>
<nav aria-label="Main"><a class="wide" href="/#questions">Questions</a><a class="wide" href="${TEST}">Benchmark</a>${link("/docs", "Docs")}<a class="wide" href="${c.env.REPO_URL}">GitHub</a></nav>
${p.here === "/app" ? html`<button class="btn" id="signout" type="button">Sign out</button>` : html`<a class="btn" href="${p.here === "/start" ? "/app" : "/start"}">${p.here === "/start" ? "Your account" : "Get a free key"}</a>`}
</header>
<main id="main">
${p.body}
</main>
<footer class="foot">
<div class="wrap">
${FOOT(c).map(([title, links]) => html`<div><h2>${title}</h2><ul>${links.map(([href, text]) => html`<li>${link(href, text)}</li>`)}</ul></div>`)}
<p>${PRODUCT} is made by Sumora, India. Write to <a href="mailto:support@trysumora.com">support@trysumora.com</a>.</p>
</div>
</footer>
</body>
</html>`;
  return new Response(doc.text, {
    status: p.status ?? 200,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": p.own ? "no-store" : "public, max-age=300" },
  });
}

/**
 * A wall of flaps. Inside is plain HTML, one <p> for each line, with its size in data-k. flaps.js puts it on the wall;
 * without scripts it simply stands there. `grid` is a class of style.css that says how many flaps the wall has.
 */
export const wall = (grid: string, lines: Html) => html`<div class="wall ${grid}" data-wall><div class="plain">${lines}</div></div>`;

/** Where a key lands. key.js puts it there; the key itself is text over the flaps, to select and to read aloud. */
export const keyWall = (output: Html) => html`<div class="key-wall"><div class="wall w-key"><div class="plain"><p data-st="dim">ppl_live_</p></div></div>${output}</div>`;

/** One short text on flaps, `cols` letters wide. */
export const word = (text: string, cols: number, o: { id?: string; st?: "bad" } = {}) =>
  html`<span class="wall word"${o.id && html` id="${o.id}"`}${o.st && html` data-st="${o.st}"`} data-word data-cols="${cols}"><span class="plain">${text}</span></span>`;

/** A box to type in whose letters fall onto flaps. The input itself is a plain one. */
export const field = (grid: string, input: Html) => html`<div class="field"><div class="wall ${grid}" aria-hidden="true"></div><i class="caret" aria-hidden="true"></i>${input}</div>`;

/** The small arrow on a button. */
export const ARROW = html`<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 8h11M9 3.5 13.5 8 9 12.5"/></svg>`;

/** Commands with a copy button. The button is made by the script, so without scripts there is none. */
export const terminal = (label: string, code: Html | string) => html`<div class="term" data-copy><pre tabindex="0" aria-label="${label}"><code>${code}</code></pre></div>`;

/** The one line that hands all of this to an agent. */
export const forAgent = (origin: string) => html`<div class="term says" data-copy><pre tabindex="0" aria-label="A line for your agent"><code>Read ${origin}/llms.txt and set it up for me</code></pre></div>`;

export const problem = (c: Ctx, e: ApiError): Response =>
  page(c, {
    title: `${e.status === 404 ? "Nothing here" : "That did not work"} | ${PRODUCT}`,
    own: true,
    status: e.status,
    scripts: ["flaps.js"],
    body: html`<section class="sheet lost">${word(String(e.status), 3)}<h1>${e.status === 404 ? "There is nothing here" : "That did not work"}</h1><p class="lede">${e.message}</p><p class="act"><a class="btn ink" href="/">To the front page</a><a class="link" href="/docs">Read the docs</a></p></section>`,
  });

const KEY = html`<span data-key>YOUR_KEY</span>`;
/** The script puts another question here when somebody picks one. */
const QUESTION = html`<span data-question>who?website=acme.com</span>`;

const ALL = html`One line, all three questions: your agent picks the right one.`;

/** The ready lines on /start and /docs. The script puts the real key in; it is never part of the page. */
export function snippets(origin: string): { id: string; title: string; note?: Html; code: Html }[] {
  return [
    { id: "curl", title: "curl", code: html`curl "${origin}/v1/${QUESTION}" \\
  -H "Authorization: Bearer ${KEY}"` },
    {
      id: "python",
      title: "Python",
      code: html`import json, urllib.request

ask = urllib.request.Request(
    "${origin}/v1/${QUESTION}",
    headers={"Authorization": "Bearer ${KEY}", "User-Agent": "my-program"},
)
print(json.load(urllib.request.urlopen(ask)))`,
    },
    {
      id: "javascript",
      title: "JavaScript",
      code: html`const res = await fetch("${origin}/v1/${QUESTION}", {
  headers: { Authorization: "Bearer ${KEY}" },
});
console.log(await res.json());`,
    },
    {
      id: "claude",
      title: "Claude Code",
      note: ALL,
      code: html`claude mcp add --transport http sumora ${origin}/mcp \\
  --header "Authorization: Bearer ${KEY}"`,
    },
    {
      id: "codex",
      title: "Codex",
      note: html`Goes into <code>~/.codex/config.toml</code>. ${ALL}`,
      code: html`[mcp_servers.sumora]
url = "${origin}/mcp"
http_headers = { Authorization = "Bearer ${KEY}" }`,
    },
    {
      id: "cursor",
      title: "Cursor",
      note: html`Goes into <code>~/.cursor/mcp.json</code>. ${ALL}`,
      code: html`{
  "mcpServers": {
    "sumora": {
      "url": "${origin}/mcp",
      "headers": { "Authorization": "Bearer ${KEY}" }
    }
  }
}`,
    },
  ];
}

/** A question whose web search the caller pays for. */
export const ownSearch = (c: Ctx): Html => terminal("Ask with your own search key", html`curl "${c.url.origin}/v1/who?website=acme.com" \\
  -H "Authorization: Bearer YOUR_KEY" \\
  -H "X-Search-Provider: ${providers(c.env)[0] ?? ""}" \\
  -H "X-Search-Key: YOUR_SEARCH_KEY"`);

/** Six ways to ask, one at a time, for one of the three questions. Without scripts all six stand below each other. */
export const ways = (origin: string): Html => html`<div class="ways" data-ways>
${snippets(origin).map((s) => html`<section aria-labelledby="way-${s.id}" data-way><h3 id="way-${s.id}">${s.title}</h3>${s.note && html`<p>${s.note}</p>`}${terminal(`${s.title} example`, s.code)}</section>`)}
<div class="pick" data-questions role="group" aria-label="Pick a question" hidden>${NAMES.map((k, i) => html`<button type="button" data-ask="${k}?website=acme.com${k === "signals" ? "&days=7" : ""}" aria-pressed="${i === 0 ? "true" : "false"}">${WORDS[k].asks}</button>`)}</div>
</div>`;
