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
const LOGO = html`<img src="/static/logo.png" alt="" width="30" height="30">`;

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
<meta property="og:image" content="${o}/static/share.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="A website, the name of the person who runs it, and the pages that say so">
<meta name="twitter:card" content="summary_large_image">`}
<meta name="theme-color" content="#fbf9f4">
<link rel="icon" href="/static/logo.png" type="image/png">
<link rel="apple-touch-icon" href="/static/touch.png">
${["Geist-Variable", "GeistSerif-Regular"].map((f) => html`<link rel="preload" href="/static/fonts/${f}.woff2" as="font" type="font/woff2" crossorigin>`)}
<link rel="stylesheet" href="/static/style.css">
${["liquid.js", ...(p.scripts ?? [])].map((s) => html`<script type="module" src="/static/${s}"></script>`)}
</head>
<body>
<a class="skip" href="#main">Skip to the content</a>
<header class="bar">
<a class="brand" href="/">${LOGO}<span>Sumora <b>Free API</b></span></a>
<nav aria-label="Main"><a class="wide" href="/#questions">Questions</a><a class="wide" href="${TEST}">Benchmark</a>${link("/docs", "Docs")}<a class="wide" href="${c.env.REPO_URL}">GitHub</a></nav>
${p.here === "/app" ? html`<button class="btn ink s" id="signout" type="button">Sign out</button>` : html`<a class="btn ink s" href="${p.here === "/start" ? "/app" : "/start"}">${p.here === "/start" ? "Your account" : "Get a free key"}</a>`}
</header>
<main id="main">
${p.body}
</main>
<footer class="foot">
${ground("sun", 3, { foot: false })}
<div class="w">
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

/** x, y, width in pixels, half turns so far (even: the yellow side), what lies on top where it crosses itself, and x and y on phones. */
type Mark = [x: number, y: number, w: number, t: number, z?: number, mx?: number, my?: number];
/**
 * Marks that the ribbon runs through, see ribbon.js. x and y are per cent of the element the marks stand in. With a
 * name a new ribbon starts here, without one the last one goes on. Never lead the black side behind dark words.
 */
export const way = (name: string, marks: Mark[], o: { meter?: boolean } = {}): Html =>
  html`<i class="way" aria-hidden="true" data-way="${name}"${o.meter && html` data-meter`} data-marks="${JSON.stringify(marks)}"></i>`;

/** The same line as `edge` in liquid.js, which lets it swell. */
function edge(k: number, f: number): string {
  let d = "";
  for (let i = 0; i <= 24 * f; i++) {
    const x = (i / (24 * f)) * 1000;
    const y = 50 + Math.sin(x * 0.0052 * f + k) * 30 + Math.sin(x * 0.0113 * f - k * 2) * 16;
    d += `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`;
  }
  return d;
}
/** The colour behind a section. Its edges are never straight. `f`: how many waves. */
export function ground(tone: "sun" | "ink", k = 0, { foot = true, f = 1 }: { foot?: boolean; f?: number } = {}): Html {
  const wave = (d: string) => html`<svg viewBox="0 0 1000 100" preserveAspectRatio="none"><path d="${d}"/></svg>`;
  return html`<div class="ground ${tone}" data-ground="${k} ${f}" aria-hidden="true">${wave(`${edge(k, f)}V101H0Z`)}${foot && wave(`${edge(k + 2, f)}V-1H0Z`)}</div>`;
}

/** The small arrow. */
export const ARROW = html`<svg class="arrow" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12h15.5M13 5.5l6.5 6.5-6.5 6.5"/></svg>`;
/** The round button at the end of a sentence. */
export const go = (label: string): Html => html`<button class="go" type="submit" aria-label="${label}">${ARROW}</button>`;

/** The gap in a sentence: a plain input as wide as what stands in it, on a line that waves. liquid.js moves both. */
export const gap = (input: Html, hint: string): Html =>
  html`<span class="gap" data-empty><span class="ghost" aria-hidden="true">${hint}</span><svg aria-hidden="true"><path/><path/></svg>${input}</span>`;
/** A field of a plain form, on the same line. It works without scripts. */
export const line = (input: Html): Html => html`<span class="gap full" data-line><svg aria-hidden="true"><path/><path/></svg>${input}</span>`;

/** Commands with a copy button. The button is made by the script, so without scripts there is none. */
export const terminal = (label: string, code: Html | string) => html`<div class="code" data-copy><pre tabindex="0" aria-label="${label}"><code>${code}</code></pre></div>`;

/** The one line that hands all of this to an agent. */
export const forAgent = (origin: string) => html`<div class="code says" data-copy><pre tabindex="0" aria-label="A line for your agent"><code>Read ${origin}/llms.txt and set it up for me</code></pre></div>`;

export const problem = (c: Ctx, e: ApiError): Response =>
  page(c, {
    title: `${e.status === 404 ? "Nothing here" : "That did not work"} | ${PRODUCT}`,
    own: true,
    status: e.status,
    body: html`<section class="lost">
${way("lost", [[104, -8, 150, 0.1, 0, 110, -6], [80, 16, 170, 0.3, 40, 84, 10], [56, 30, 190, 0.2, 80, 40, 22], [66, 60, 190, -0.1, 0, 74, 44], [90, 48, 180, 0.5, -60, 104, 36], [97, 78, 200, 1.0, 0, 118, 66], [78, 106, 220, 1.0, 0, 122, 100]])}
<div class="w"><p class="code-no" aria-hidden="true">${e.status}</p><h1 class="h2">${e.status === 404 ? "There is nothing here" : "That did not work"}</h1><p class="sub">${e.message}</p><p class="act"><a class="btn" href="/">To the front page ${ARROW}</a><a class="link" href="/docs">Read the docs</a></p></div></section>`,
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
<div class="words" data-questions role="group" aria-label="Pick a question" hidden>${NAMES.map((k, i) => html`<button type="button" data-ask="${k}?website=acme.com${k === "signals" ? "&days=7" : ""}" aria-pressed="${i === 0 ? "true" : "false"}">${WORDS[k].asks}</button>`)}</div>
<div class="ways-all">${snippets(origin).map((s) => html`<section aria-labelledby="way-${s.id}" data-one><h3 id="way-${s.id}">${s.title}</h3>${terminal(`${s.title} example`, s.code)}${s.note && html`<p>${s.note}</p>`}</section>`)}</div>
</div>`;
