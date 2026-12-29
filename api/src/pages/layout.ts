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
  /** Only the sign above and the two rules below, for a page that asks one thing. */
  bare?: boolean;
  status?: number;
}

/** Sumora's own sign, and the picture in share.png. They are not under the MIT licence: if you run this for others, put yours here. */
const LOGO = html`<img src="/static/logo.png" alt="" width="28" height="28">`;

const HOME = "https://trysumora.com";
const TEST = `${HOME}/benchmark`;
const FOOT = (c: Ctx): [string, string][] => [
  ["Docs", "/docs"], ["Your account", "/app"], ["Benchmark", TEST], ["GitHub", c.env.REPO_URL], ["For agents", "/llms.txt"],
  ["Terms", "/terms"], ["Privacy", "/privacy"], ["Leave me out", "/remove"], ["Contact", `${HOME}/contact`],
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
<meta property="og:image" content="${o}/static/share.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="A website, the name of the person who runs it, and the pages that say so">
<meta name="twitter:card" content="summary_large_image">`}
<meta name="theme-color" content="#fbf9f4">
<link rel="icon" href="/static/logo.png" type="image/png">
<link rel="apple-touch-icon" href="/static/touch.png">
${["Geist-Variable", "GeistSerif-Regular"].map((f) => html`<link rel="preload" href="/static/fonts/${f}.woff2" as="font" type="font/woff2" crossorigin>`)}
<link rel="stylesheet" href="/static/style.css">
${(p.scripts ?? ["common.js"]).map((s) => html`<script type="module" src="/static/${s}"></script>`)}
</head>
<body>
<a class="skip" href="#main">Skip to the content</a>
<header class="bar">
<a class="brand" href="/">${LOGO}<span>Sumora <b>Free API</b></span></a>
${!p.bare && html`<nav aria-label="Main"><a href="${TEST}">Benchmark</a>${link("/docs", "Docs")}<a href="${c.env.REPO_URL}">GitHub</a></nav>
${p.here === "/app" ? html`<button class="btn dark s" id="signout" type="button">Sign out</button>` : html`<a class="btn dark s" href="${p.here === "/start" ? "/app" : "/start"}">${p.here === "/start" ? "Your account" : "Get a free key"}</a>`}`}
</header>
<main id="main">
${p.body}
</main>
<footer class="foot">
<span>Made by <a href="${HOME}">Sumora</a> in India</span>
${FOOT(c).filter(([, href]) => !p.bare || ["/terms", "/privacy"].includes(href)).map(([text, href]) => link(href, text))}
</footer>
</body>
</html>`;
  return new Response(doc.text, {
    status: p.status ?? 200,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": p.own ? "no-store" : "public, max-age=300" },
  });
}

/** One field and its button in one white line. It works without scripts. */
export const pill = (input: Html, label: string): Html => html`<div class="pill">${input}<button class="btn" type="submit">${label}</button></div>`;

/** A line that opens. */
export const fold = (title: string, body: Html, id = ""): Html =>
  html`<details class="fold"${id && html` id="${id}"`}><summary><h2>${title}</h2><i aria-hidden="true"></i></summary><div class="in">${body}</div></details>`;

/** Commands with a copy button. The button is made by the script, so without scripts there is none. */
export const terminal = (label: string, code: Html | string) => html`<div class="code" data-copy><pre tabindex="0" aria-label="${label}"><code>${code}</code></pre></div>`;

/** The one line that hands all of this to an agent. */
export const forAgent = (origin: string) => html`<div class="code says" data-copy><pre tabindex="0" aria-label="A line for your agent"><code>Read ${origin}/llms.txt and set it up for me</code></pre></div>`;

/** A page for an error. `again` is one of our own addresses, where to start once more. */
export const problem = (c: Ctx, e: ApiError): Response =>
  page(c, {
    title: `${e.status === 404 ? "Nothing here" : "That did not work"} | ${PRODUCT}`,
    own: true,
    status: e.status,
    body: html`<section class="top"><div class="w"><h1>${e.status === 404 ? "There is nothing here" : "That did not work"}</h1><p class="sub">${e.message}</p><p class="act"><a class="btn" href="${typeof e.more.again === "string" ? e.more.again : "/"}">${e.more.again ? "Try again" : "To the front page"}</a><a class="link" href="/docs">Read the docs</a></p></div></section>`,
  });

const KEY = html`<span data-key>YOUR_KEY</span>`;
/** The script puts another question here when somebody picks one. */
const QUESTION = html`<span data-question>who?website=acme.com</span>`;

const NO_KEY = html`You need no key.`;

/** What to press after the line was added, in the words of the makers. */
const THEN = {
  claude: html`Then type <code>/mcp</code> in Claude Code, pick sumora and sign in. ${NO_KEY}`,
  codex: html`It opens the sign-in page. If not, run <code>codex mcp login sumora</code>. ${NO_KEY}`,
  cursor: html`Goes into <code>~/.cursor/mcp.json</code>. Then sign in when Cursor asks for it. ${NO_KEY}`,
};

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
    { id: "claude", title: "Claude Code", note: THEN.claude, code: html`claude mcp add --transport http sumora ${origin}/mcp` },
    { id: "codex", title: "Codex", note: THEN.codex, code: html`codex mcp add sumora --url ${origin}/mcp` },
    { id: "cursor", title: "Cursor", note: THEN.cursor, code: html`{
  "mcpServers": {
    "sumora": { "url": "${origin}/mcp" }
  }
}` },
  ];
}

/** The MCP server with a key instead of signing in, for servers and scripts where nobody can press Allow. */
export const withKey = (origin: string): Html => html`<h3>Claude Code</h3>
${terminal("Claude Code with a key", html`claude mcp add --transport http sumora ${origin}/mcp \\
  --header "Authorization: Bearer YOUR_KEY"`)}
<h3>Codex, in <code>~/.codex/config.toml</code></h3>
${terminal("Codex with a key", html`[mcp_servers.sumora]
url = "${origin}/mcp"
http_headers = { Authorization = "Bearer YOUR_KEY" }`)}
<h3>Cursor, in <code>~/.cursor/mcp.json</code></h3>
${terminal("Cursor with a key", html`{
  "mcpServers": {
    "sumora": {
      "url": "${origin}/mcp",
      "headers": { "Authorization": "Bearer YOUR_KEY" }
    }
  }
}`)}`;

/** A question whose web search the caller pays for. */
export const ownSearch = (c: Ctx): Html => terminal("Ask with your own search key", html`curl "${c.url.origin}/v1/who?website=acme.com" \\
  -H "Authorization: Bearer YOUR_KEY" \\
  -H "X-Search-Provider: ${providers(c.env)[0] ?? ""}" \\
  -H "X-Search-Key: YOUR_SEARCH_KEY"`);

/** Six ways to ask, one at a time, for one of the four questions. Without scripts all six stand below each other. */
export const ways = (origin: string): Html => html`<div class="ways" data-ways>
<div class="tabs" data-questions role="group" aria-label="Pick a question" hidden>${NAMES.map((k, i) => html`<button type="button" data-ask="${k}?website=acme.com${k === "signals" ? "&days=7" : k === "buyers" ? "&days=14" : ""}" aria-pressed="${i === 0 ? "true" : "false"}">${WORDS[k].tab}</button>`)}</div>
<div class="ways-all">${snippets(origin).map((s) => html`<section aria-labelledby="way-${s.id}" data-one><h3 id="way-${s.id}">${s.title}</h3>${terminal(`${s.title} example`, s.code)}${s.note && html`<p>${s.note}</p>`}</section>`)}</div>
</div>`;
