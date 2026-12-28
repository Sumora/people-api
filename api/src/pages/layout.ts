import type { Ctx } from "../env";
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

const LOGO = html`<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><rect width="24" height="24" rx="6" fill="#201b15"/><circle cx="12" cy="9" r="3.4" fill="#fff44f"/><path d="M5.6 19c.5-3.6 3-5.3 6.4-5.3s5.9 1.7 6.4 5.3" fill="none" stroke="#fff44f" stroke-width="2.4" stroke-linecap="round"/></svg>`;

export function page(c: Ctx, p: Page): Response {
  const link = (href: string, text: string) => html`<a href="${href}"${p.here === href ? html` aria-current="page"` : ""}>${text}</a>`;
  const doc = html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${p.title}</title>
${p.description && html`<meta name="description" content="${p.description}"><meta property="og:title" content="${p.title}"><meta property="og:description" content="${p.description}">`}
${p.own ? html`<meta name="robots" content="noindex">` : html`<link rel="canonical" href="${c.url.origin}${c.url.pathname}">`}
<meta name="theme-color" content="#f0ece3">
<link rel="icon" href="/static/icon.svg" type="image/svg+xml">
<link rel="preload" href="/static/fonts/Geist-Variable.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/static/style.css">
${(p.scripts ?? []).map((s) => html`<script type="module" src="/static/${s}"></script>`)}
</head>
<body>
<a class="skip" href="#main">Skip to the content</a>
<header class="frame nav">
<a class="brand" href="/">${LOGO}<span>${PRODUCT}</span></a>
<nav aria-label="Main">${link("/docs", "Docs")}<a class="wide" href="https://trysumora.com/people-api">Test results</a><a class="wide" href="${c.env.REPO_URL}">GitHub</a></nav>
${p.here === "/app" ? html`<button class="btn small ghost" id="signout" type="button">Sign out</button>` : html`<a class="btn small" href="${p.here === "/start" ? "/app" : "/start"}">${p.here === "/start" ? "Your account" : "Get a key"}</a>`}
</header>
<main id="main">
${p.body}
</main>
<footer class="frame foot">
<p>${PRODUCT} is made by <a href="https://trysumora.com">Sumora</a>, India. Write to <a href="mailto:support@trysumora.com">support@trysumora.com</a>.</p>
<ul><li>${link("/remove", "Leave me out")}</li><li>${link("/terms", "Terms")}</li><li>${link("/privacy", "Privacy")}</li><li><a href="/openapi.json">OpenAPI</a></li><li><a href="/llms.txt">For models</a></li><li><a href="${c.env.REPO_URL}">Source, MIT</a></li></ul>
</footer>
</body>
</html>`;
  return new Response(doc.text, {
    status: p.status ?? 200,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": p.own ? "no-store" : "public, max-age=300" },
  });
}

/** Commands with a copy button. The button is made by the script, so without scripts there is none. */
export const terminal = (label: string, code: Html | string) => html`<div class="term" data-copy><pre tabindex="0" aria-label="${label}"><code>${code}</code></pre></div>`;

/** The one line that hands all of this to an agent. */
export const forAgent = (origin: string) => html`<div class="term says" data-copy><pre tabindex="0" aria-label="A line for your agent"><code>Read ${origin}/llms.txt and set it up for me</code></pre></div>`;

export const problem = (c: Ctx, e: ApiError): Response =>
  page(c, {
    title: `${e.status === 404 ? "Nothing here" : "That did not work"} | ${PRODUCT}`,
    own: true,
    status: e.status,
    body: html`<section class="frame narrow"><h1>${e.status === 404 ? "There is nothing here" : "That did not work"}</h1><p class="lede">${e.message}</p><p class="act"><a class="btn" href="/">To the front page</a></p></section>`,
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

/** Six ways to ask, one at a time, for one of the three questions. Without scripts all six stand below each other. */
export const ways = (origin: string): Html => html`<div class="ways" data-ways>
<div class="pick" data-questions role="group" aria-label="Pick a question" hidden>${NAMES.map((k, i) => html`<button type="button" data-ask="${k}?website=acme.com${k === "signals" ? "&days=7" : ""}" aria-pressed="${i === 0 ? "true" : "false"}">${WORDS[k].asks}</button>`)}</div>
${snippets(origin).map((s) => html`<section aria-labelledby="way-${s.id}" data-way><h3 id="way-${s.id}">${s.title}</h3>${s.note && html`<p>${s.note}</p>`}${terminal(`${s.title} example`, s.code)}</section>`)}
</div>`;
