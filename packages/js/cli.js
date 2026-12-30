#!/usr/bin/env node
import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { HOME, Sumora, SumoraError, VERSION, keyFile } from "./index.js";

const HELP = `sumora ${VERSION}

  sumora login                 get a key by e-mail: 200 answers free, no card
  sumora who acme.com          who runs it
  sumora company acme.com      what it does, where it is, how big it is
  sumora signals acme.com      what happened there lately
  sumora buyers yourshop.com   who has a reason to buy from you now
  sumora credit                what is left
  sumora mcp                   the MCP server for Claude, Cursor and others
  sumora logout                forget the key on this computer

  --json  --days 14  --company "Acme Pumps"  --country US  --fresh

Docs: ${HOME}/docs`;

/** Texts come from web pages: nothing in them may steer the terminal. */
// eslint-disable-next-line no-control-regex
const clean = (v) => String(v).replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]+/g, " ");
const print = (...lines) => console.log(lines.map(clean).join("\n"));

const SHOW = {
  who: (a) => print(`${a.name}, ${a.job} (${a.sure})`, a.source, ...(a.note ? [`But: ${a.note}`] : [])),
  company: (a) => {
    for (const [name, f] of Object.entries(a.facts)) print(`${name.padEnd(11)} ${f.value}${f.said ? ` (${f.said})` : ""}  [${f.sure}]`, `${" ".repeat(12)}${f.source}`);
    for (const [name, link] of Object.entries(a.links)) print(`${name.padEnd(11)} ${link}`);
  },
  signals: (a) => a.signals.forEach((s, i) => print(...(i ? [""] : []), `${s.date}  ${s.kind}  (${s.sure})`, s.what, ...(s.why ? [s.why] : []), s.source)),
  buyers: (a) => {
    print(`You sell: ${a.seller.what}`, `To: ${a.seller.buyers}`);
    for (const c of a.companies) print("", `${c.company}  ${c.website}`, `${c.date}  ${c.kind}  (${c.sure})`, c.what, c.why, c.source);
    print("", "The reason is our conclusion, so read the page before you write.");
  },
};

async function login() {
  const talk = createInterface({ input: process.stdin, output: process.stderr });
  try {
    const api = new Sumora({ apiKey: null });
    const email = (await talk.question("Your e-mail address: ")).trim();
    const sent = await api.request("POST", "/v1/signup", { body: { email }, needsKey: false });
    console.error(clean(sent.message));
    console.error(`By going on you accept ${HOME}/terms`);
    const code = (await talk.question("The 6 digits: ")).replace(/\s/g, "");
    const got = await api.request("POST", "/v1/signup/verify", { body: { email, code }, needsKey: false });
    const file = keyFile();
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(file, `${got.api_key}\n`, { mode: 0o600 });
    if (process.platform !== "win32") chmodSync(file, 0o600);
    console.error(`Done. You have $${got.credit_usd} of credit. The key is in ${file}\nTry: sumora who trysumora.com`);
  } finally {
    talk.close();
  }
}

async function main() {
  const { values: o, positionals } = parseArgs({
    allowPositionals: true,
    options: { json: { type: "boolean" }, fresh: { type: "boolean" }, days: { type: "string" }, company: { type: "string" }, country: { type: "string" }, help: { type: "boolean", short: "h" }, version: { type: "boolean", short: "v" } },
  });
  const [what, ...websites] = positionals;
  if (o.version) return print(VERSION);
  if (o.help || !what) return console.log(HELP);
  if (what === "mcp") {
    if (process.stdin.isTTY) console.error("This is an MCP server: an app starts it and talks to it. How to add it: https://github.com/Sumora/people-api/tree/main/packages/js#mcp");
    return (await import("./mcp.js")).serve();
  }
  if (what === "login") return login();
  if (what === "logout") return rmSync(keyFile(), { force: true });
  const api = new Sumora();
  if (what === "credit") {
    const a = await api.account();
    return o.json ? console.log(JSON.stringify(a)) : print(`$${a.credit_left_usd} left, $${a.used_today_usd} used today. More: ${HOME}/app`);
  }
  if (!SHOW[what]) throw new SumoraError("usage", `There is no "${what}". See: sumora --help`);
  if (!websites.length) throw new SumoraError("usage", `Which website? Like: sumora ${what} acme.com`);
  for (const website of websites) {
    const a = await api[what](website, { days: o.days, company: o.company, country: o.country, fresh: o.fresh });
    if (o.json) console.log(JSON.stringify(a));
    else {
      if (websites.length > 1) print(`${website}:`);
      if (a.found) SHOW[what](a);
      else print(`Nothing found, nothing charged. ${a.why ?? ""}`);
    }
  }
}

main().catch((e) => {
  console.error(clean(e instanceof SumoraError ? e.message : (e?.code?.startsWith?.("ERR_PARSE_ARGS") ? e.message : `Something broke: ${e?.message}`)));
  process.exitCode = e instanceof SumoraError && e.code !== "usage" ? 1 : 2;
});
