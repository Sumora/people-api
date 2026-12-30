import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Sumora } from "../index.js";

const CLI = fileURLToPath(new URL("../cli.js", import.meta.url));
const PERSON = { found: true, name: "Ann \u001b[31mLee", job: "Founder", sure: "sure", source: "https://acme.com/about", sources: [], note: null, why: null, website: "acme.com", charged_usd: 0.005, credit_left_usd: 0.995 };
let asked, home, base, server, next;

before(async () => {
  server = createServer(async (q, a) => {
    let body = "";
    for await (const part of q) body += part;
    asked.push({ method: q.method, url: q.url, headers: q.headers, body: body && JSON.parse(body) });
    const say = (status, what, headers = {}) => a.writeHead(status, { "content-type": "application/json", ...headers }).end(typeof what === "string" ? what : JSON.stringify(what));
    if (next) return say(...next);
    if (q.url === "/v1/signup") return say(202, { message: "A code is on its way." });
    if (q.url === "/v1/signup/verify") return say(200, { api_key: "ppl_live_new", credit_usd: 1, new_account: true });
    if (q.url === "/mcp") {
      const { id, method } = JSON.parse(body);
      if (method === "tools/list") return say(200, { jsonrpc: "2.0", id, result: { tools: [{ name: "find_person" }] } });
      if (id === "slow") await new Promise((r) => setTimeout(r, 400));
      return say(200, { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: "Ann Lee" }] } });
    }
    say(200, PERSON);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
beforeEach((t) => {
  asked = [];
  next = null;
  home = mkdtempSync(join(tmpdir(), "sumora-"));
});

const run = (args, { typed = "", env = {} } = {}) =>
  new Promise((done) => {
    const { SUMORA_API_KEY: _, ...outside } = process.env;
    const p = spawn(process.execPath, [CLI, ...args], { env: { ...outside, XDG_CONFIG_HOME: home, SUMORA_BASE_URL: base, ...env } });
    let out = "", err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => {
      err += d;
      if (/: $/.test(String(d)) && typed.length) p.stdin.write(`${typed.shift()}\n`);
    });
    if (typeof typed === "string") p.stdin.end(typed);
    p.on("close", (code) => done({ code, out, err }));
  }).finally(() => rmSync(home, { recursive: true, force: true }));
const mcp = async (messages, env) => (await run(["mcp"], { typed: messages.map((m) => `${typeof m === "string" ? m : JSON.stringify({ jsonrpc: "2.0", ...m })}\n`).join(""), env })).out.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
const KEY = { SUMORA_API_KEY: "ppl_live_a" };

test("a question carries the key and only what was said", async () => {
  const a = await new Sumora({ apiKey: "ppl_live_a", baseUrl: `${base}/`, searchProvider: "linkup", searchKey: "s" }).who("acme.com", { country: "US", company: undefined, fresh: true, idempotencyKey: "x" });
  assert.equal(a.job, "Founder");
  assert.equal(asked[0].url, "/v1/who?website=acme.com&country=US&fresh=1");
  assert.equal(asked[0].headers.authorization, "Bearer ppl_live_a");
  assert.equal(asked[0].headers["x-search-provider"], "linkup");
  assert.equal(asked[0].headers["idempotency-key"], "x");
});

test("an error has its code and how long to wait", async () => {
  const api = new Sumora({ apiKey: "k", baseUrl: base });
  next = [429, { error: "slow_down", message: "At most 30." }, { "retry-after": "7" }];
  await assert.rejects(api.signals("acme.com", { days: 3 }), { name: "SumoraError", code: "slow_down", status: 429, retryAfter: 7, message: "At most 30." });
  next = [502, "<html>"];
  await assert.rejects(api.company("acme.com"), { code: "not_json", status: 502 });
  next = [302, "{}", { location: "/elsewhere" }];
  await assert.rejects(api.company("acme.com"), { code: "no_connection" });
  assert.equal(asked.length, 3, "a redirect is not followed with the key");
  await assert.rejects(new Sumora({ apiKey: null, baseUrl: base }).buyers("acme.com"), { code: "no_key" });
});

test("the command line prints an answer, without what steers a terminal", async () => {
  const { code, out } = await run(["who", "acme.com", "--country", "US"], { env: KEY });
  assert.equal(code, 0);
  assert.equal(out, "Ann  [31mLee, Founder (sure)\nhttps://acme.com/about\n");
});

test("it says what is wrong and ends with a number that is not 0", async () => {
  const none = await run(["who", "acme.com"]);
  assert.deepEqual([none.code, none.out], [1, ""]);
  assert.match(none.err, /npx sumora login/);
  assert.equal((await run(["what"], { env: KEY })).code, 2);
  assert.equal((await run(["who", "--nothing"], { env: KEY })).code, 2);
});

test("login saves the key for its owner only", async () => {
  const kept = home;
  const p = new Promise((done) => {
    const { SUMORA_API_KEY: _, ...outside } = process.env;
    const child = spawn(process.execPath, [CLI, "login"], { env: { ...outside, XDG_CONFIG_HOME: kept, SUMORA_BASE_URL: base } });
    const typed = ["ann@acme.com", "123 456"];
    let err = "";
    child.stderr.on("data", (d) => {
      err += d;
      if (typed.length && String(d).endsWith(": ")) child.stdin.write(`${typed.shift()}\n`);
    });
    child.on("close", (code) => done({ code, err }));
  });
  const { code, err } = await p;
  const file = join(kept, "sumora", "key");
  assert.equal(code, 0, err);
  assert.equal(readFileSync(file, "utf8"), "ppl_live_new\n");
  if (process.platform !== "win32") assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(asked.map((q) => q.body), [{ email: "ann@acme.com" }, { email: "ann@acme.com", code: "123456" }]);
  assert.ok(!err.includes("ppl_live_new"));
  await run(["logout"]);
  assert.ok(!existsSync(file));
});

test("mcp: greets and lists without a key, and says how to get one", async () => {
  const said = await mcp([
    { id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } },
    { method: "notifications/initialized" },
    { id: 2, method: "tools/list" },
    { id: 3, method: "tools/call", params: { name: "find_person", arguments: { website: "acme.com" } } },
    "not json",
  ]);
  const by = Object.fromEntries(said.map((m) => [m.id, m]));
  assert.equal(by[1].result.protocolVersion, "2025-06-18");
  assert.equal(by[2].result.tools[0].name, "find_person");
  assert.equal(by[3].result.isError, true);
  assert.match(by[3].result.content[0].text, /npx sumora login/);
  assert.equal(by.null.error.code, -32700);
  assert.equal(asked.length, 1, "only the list was asked for");
});

test("mcp: hands a question over with the key, for both generations of the protocol", async () => {
  const meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28" };
  const said = await mcp([{ id: "a", method: "tools/call", params: { name: "find_person", arguments: { website: "acme.com" }, _meta: meta } }], KEY);
  assert.equal(said[0].result.content[0].text, "Ann Lee");
  const h = asked[0].headers;
  assert.deepEqual([h.authorization, h["mcp-protocol-version"], h["mcp-method"], h["mcp-name"]], ["Bearer ppl_live_a", "2026-07-28", "tools/call", "find_person"]);
});

test("mcp: a trouble is something the model can read, and a question taken back gets no answer", async () => {
  next = [429, { error: "slow_down", message: "At most 30." }];
  assert.deepEqual((await mcp([{ id: 1, method: "tools/call", params: { name: "find_person" } }], KEY))[0].result, { isError: true, content: [{ type: "text", text: "slow_down: At most 30." }] });
  next = null;
  home = mkdtempSync(join(tmpdir(), "sumora-"));
  const said = await mcp([{ id: "slow", method: "tools/call", params: { name: "find_person" } }, { method: "notifications/cancelled", params: { requestId: "slow" } }, { id: 2, method: "ping" }], KEY);
  assert.deepEqual(said, [{ jsonrpc: "2.0", id: 2, result: {} }]);
});
