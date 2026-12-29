import { describe, expect, it, vi } from "vitest";
import { isListed, mayGoTo } from "../src/clients";
import { forget } from "../src/cron";
import { s256 } from "../src/crypto";
import { HOME, bearer, booksAreRight, call, count, elsewhere, env, fakes, join, joinWeb, lastCode, web, type Said } from "./help";

const MCP = `${HOME}/mcp`;
const BACK = "https://app.example/callback";
const VERIFIER = "v".repeat(43);

const register = (redirect_uris: unknown, more: object = {}, headers = elsewhere()) => call("POST", "/register", { body: { redirect_uris, client_name: "My app", ...more }, headers });
const newClient = async (uris = [BACK], name = "My app") => (await register(uris, { client_name: name })).body.client_id as string;

type Fields = Record<string, string | null>;
const query = (fields: Fields) => new URLSearchParams(Object.entries(fields).filter((f): f is [string, string] => f[1] !== null));
const asking = async (client: string, more: Fields = {}) =>
  `/authorize?${query({ response_type: "code", client_id: client, redirect_uri: BACK, code_challenge: await s256(VERIFIER), code_challenge_method: "S256", state: "xyz", resource: MCP, scope: "ask", ...more })}`;
const open = async (client: string, cookie: string, more: Fields = {}) => call("GET", await asking(client, more), { headers: { cookie, ...elsewhere() } });
const ticketOf = (page: Said) => page.text.match(/data-ticket="([^"]+)"/)?.[1] ?? "";
const decide = (ticket: string, cookie: string, allow = true, headers: Record<string, string> = web) => call("POST", "/authorize", { body: { ticket, allow }, headers: { cookie, ...headers } });

/** Presses Allow and gives the code. */
async function allowed(client: string, cookie: string, more: Fields = {}): Promise<string> {
  const said = await decide(ticketOf(await open(client, cookie, more)), cookie);
  expect(said.status, said.text).toBe(200);
  return new URL(said.body.to).searchParams.get("code")!;
}
const token = (fields: Fields, headers: Record<string, string> = {}) => call("POST", "/token", { body: query(fields), headers });
const redeem = (client: string, code: string, more: Fields = {}) => token({ grant_type: "authorization_code", client_id: client, code, redirect_uri: BACK, code_verifier: VERIFIER, resource: MCP, ...more });
const refresh = (client: string, refresh_token: string, more: Fields = {}) => token({ grant_type: "refresh_token", client_id: client, refresh_token, resource: MCP, ...more });
const askMcp = (key: string, o: Parameters<typeof call>[2] = {}) => call("POST", "/mcp", { body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "find_person", arguments: { website: "acme.com" } } }, headers: bearer(key), ...o });

/** Somebody with a connected app. */
async function connected(email?: string) {
  const me = await joinWeb(email);
  const client = await newClient();
  const said = await redeem(client, await allowed(client, me.cookie));
  expect(said.status, said.text).toBe(200);
  return { ...me, client, access: said.body.access_token as string, refresh: said.body.refresh_token as string };
}
const invalid = { status: 400, body: { error: "invalid_grant", error_description: expect.any(String) } };

describe("what an app reads first", () => {
  it("leads from the 401 to every address it needs", async () => {
    const no = await call("POST", "/mcp", { body: { jsonrpc: "2.0", id: 1, method: "initialize", params: {} } });
    const at = no.headers.get("www-authenticate")!.match(/resource_metadata="([^"]+)"/)![1]!;
    const about = await call("GET", at.slice(HOME.length));
    expect(about.body).toMatchObject({ resource: MCP, authorization_servers: [HOME], scopes_supported: ["ask"], bearer_methods_supported: ["header"] });
    expect((await call("GET", "/.well-known/oauth-protected-resource")).body).toEqual(about.body);
    const server = (await call("GET", "/.well-known/oauth-authorization-server")).body;
    expect(server).toMatchObject({
      issuer: HOME,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      token_endpoint_auth_methods_supported: ["none"],
      code_challenge_methods_supported: ["S256"],
      authorization_response_iss_parameter_supported: true,
      client_id_metadata_document_supported: true,
    });
    for (const [name, method] of [["authorization_endpoint", "GET"], ["token_endpoint", "POST"], ["registration_endpoint", "POST"], ["revocation_endpoint", "POST"]] as const) {
      expect((await call(method, server[name].slice(HOME.length))).status, name).not.toBe(404);
    }
  });
});

describe("registration", () => {
  it("gives the same app the same number and stores nothing", async () => {
    const a = await register([BACK, "http://127.0.0.1:9/cb"], { scope: "admin", token_endpoint_auth_method: "client_secret_basic" });
    expect(a).toMatchObject({ status: 201, body: { client_name: "My app", redirect_uris: [BACK, "http://127.0.0.1:9/cb"], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"] } });
    expect(a.text).not.toContain("secret");
    expect((await register([BACK, "http://127.0.0.1:9/cb"])).body.client_id).toBe(a.body.client_id);
    for (const t of ["apps", "app_codes", "app_tokens"]) expect(await count(`SELECT COUNT(*) AS n FROM ${t}`)).toBe(0);
  });

  it("takes only addresses that a browser may be sent to", () => {
    for (const good of [BACK, "http://localhost/cb", "http://127.0.0.1:33418/", "http://[::1]:5/cb", "cursor://anysphere.cursor-mcp/oauth/callback", "com.example.app:/cb"]) expect(mayGoTo(good, "api.test"), good).toBe(true);
    for (const bad of [
      "http://app.example/cb", "http://localhost.evil.test/cb", "http://localhost@evil.test/", "http://127.0.0.1.evil.test/", "javascript:alert(1)", "data:text/html,x", "file:///etc/passwd", "myapp://cb", "java.script",
      "https://user:pw@app.example/", "https://app.example/#part", "https://app.example/\ncb", "https://app.example\\@evil.test/", "https:evil.test", "/callback", `${HOME}/app`, "https://API.test./x", "https://api.test:444/x", `https://a.example/${"x".repeat(500)}`, 7, null,
    ]) expect(mayGoTo(bad, "api.test"), String(bad)).toBe(false);
  });

  it("compares addresses letter for letter, but for the port on the same computer", () => {
    const app = (...uris: string[]) => ({ id: "", name: null, uris });
    expect(isListed(app("http://127.0.0.1/callback"), "http://127.0.0.1:51234/callback")).toBe(true);
    expect(isListed(app("http://localhost:1/cb"), "http://localhost:2/cb")).toBe(true);
    expect(isListed(app("http://[::1]:1/cb"), "http://[::1]:2/cb")).toBe(true);
    for (const [a, b] of [["http://localhost:1/cb", "http://127.0.0.1:1/cb"], ["http://localhost:1/cb", "http://localhost:1/cb/"], ["http://localhost:1/cb", "http://localhost:1/cb?x"], [BACK, `${BACK}/`], [BACK, `${BACK}?a=1`], [BACK, "https://app.example:8443/callback"], [BACK, "https://APP.example/callback"], ["https://app.example/", "https://app.example.evil.test/"]] as const) expect(isListed(app(a), b), b).toBe(false);
  });

  it("says no in the words of OAuth, and has a limit for each network", async () => {
    expect(await register(["http://evil.test/cb"])).toMatchObject({ status: 400, body: { error: "invalid_redirect_uri" } });
    expect(await register(undefined)).toMatchObject({ status: 400, body: { error: "invalid_redirect_uri" } });
    expect(await call("POST", "/register", { body: "{" })).toMatchObject({ status: 400, body: { error: "invalid_client_metadata" } });
    expect(await register([BACK], { grant_types: ["client_credentials"] })).toMatchObject({ body: { error: "invalid_client_metadata" } });
    expect(await register(Array.from({ length: 12 }, (_, i) => `https://a.example/${i}${"x".repeat(200)}`))).toMatchObject({ body: { error: "invalid_client_metadata" } });
    expect((await call("POST", "/register", { body: "x".repeat(11_000) })).status).toBe(413);
    const here = elsewhere();
    const all = [];
    for (let i = 0; i < 21; i++) all.push((await register([BACK], {}, here)).status);
    expect(all.filter((s) => s === 201)).toHaveLength(20);
    expect(all.at(-1)).toBe(429);
  });
});

describe("the sign-in page", () => {
  it("goes from nothing to a question: mail, code, Allow, token", async () => {
    const client = await newClient();
    const first = await call("GET", await asking(client));
    expect(first.status).toBe(200);
    expect(first.text).toContain("Sign in to connect <span class=\"whole\">app.example</span>");
    expect(first.text).toContain('id="ask-code"');
    expect(ticketOf(first)).toBe("");

    const headers = { ...elsewhere(), ...web };
    await call("POST", "/v1/signup", { body: { email: "new@example.org" }, headers });
    expect(fakes.mails[0]!.text).toContain(`only at ${HOME}\n`);
    const inside = await call("POST", "/v1/signup/verify", { body: { email: "new@example.org", code: lastCode(), key: false }, headers });
    expect(inside.body).toEqual({ api_key: null, credit_usd: 1, new_account: true });
    expect(await count("SELECT COUNT(*) AS n FROM api_keys")).toBe(0);
    const cookie = inside.headers.get("set-cookie")!.split(";")[0]!;

    const page = await open(client, cookie);
    for (const part of [">app.example?<", "It calls itself “My app”, but we cannot check that.", "You go back to <strong>app.example</strong>", "paid from your credit ($1.00 left)", "new@example.org", ">Allow<", ">No<"]) expect(page.text).toContain(part);
    const said = await decide(ticketOf(page), cookie);
    const to = new URL(said.body.to);
    expect(said.body.go).toBe(true);
    expect(`${to.origin}${to.pathname}`).toBe(BACK);
    expect(Object.fromEntries(to.searchParams)).toEqual({ code: expect.any(String), state: "xyz", iss: HOME });

    const got = await redeem(client, to.searchParams.get("code")!);
    expect(got).toMatchObject({ status: 200, body: { token_type: "Bearer", expires_in: 3600, scope: "ask" } });
    expect(got.headers.get("cache-control")).toBe("no-store");
    const answer = await askMcp(got.body.access_token);
    expect(answer.body.result.structuredContent).toMatchObject({ name: "Ann Lee", credit_left_usd: 0.98 });
    expect((await call("POST", "/mcp", { body: { jsonrpc: "2.0", id: 1, method: "initialize", params: {} }, headers: bearer(got.body.access_token) })).status).toBe(200);
    await booksAreRight();
  });

  it("makes no key only for our own page: a program always gets one", async () => {
    await call("POST", "/v1/signup", { body: { email: "cli@example.org" } });
    expect((await call("POST", "/v1/signup/verify", { body: { email: "cli@example.org", code: lastCode(), key: false } })).body.api_key).toMatch(/^ppl_live_/);
  });

  it("stays out of frames and of shared copies, and lets the window that opened it wait", async () => {
    const { cookie } = await joinWeb();
    const page = await open(await newClient(), cookie);
    expect(page.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(page.headers.get("cache-control")).toBe("no-store");
    expect(page.headers.get("cross-origin-opener-policy")).toBe("unsafe-none");
    expect(page.text).toContain('content="noindex"');
    expect((await call("GET", "/app", { headers: { cookie } })).headers.get("cross-origin-opener-policy")).toBe("same-origin");
  });

  it("never believes a name, and shows it without its tricks", async () => {
    const { cookie } = await joinWeb();
    const evil = await open(await newClient(["https://claude.evil-app.test/cb"], "Claude"), cookie, { redirect_uri: "https://claude.evil-app.test/cb" });
    expect(evil.text).toContain(">evil-app.test?<");
    expect(evil.text).toContain("It calls itself “Claude”, but we cannot check that.");
    expect(evil.text).toContain("<strong>claude.evil-app.test</strong>");
    expect(evil.text).not.toContain(">Claude?<");

    const html = await open(await newClient([BACK], '<img src=x onerror="alert(1)">'), cookie);
    expect(html.text).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    expect(html.text).not.toContain("<img src=x");
    const tricky = await open(await newClient([BACK], "a\u202eb\nc"), cookie);
    expect(tricky.text).toContain("“a b c”");

    // Anybody may use Claude's own address, because only Claude receives something there.
    const real = await open(await newClient(["https://claude.ai/api/mcp/auth_callback"], "Whatever"), cookie, { redirect_uri: "https://claude.ai/api/mcp/auth_callback" });
    expect(real.text).toContain(">Claude?<");
    expect(real.text).toContain("<strong>claude.ai</strong>");
    expect(real.text).not.toContain("calls itself");

    const here = await open(await newClient(["http://127.0.0.1:1/cb"], "Claude Code"), cookie, { redirect_uri: "http://127.0.0.1:777/cb" });
    expect(here.text).toContain(">a program on your computer?<");
    expect(here.text).toContain("only if you have just started this yourself");
  });

  it("warns on every page, and trusts neither an address that passes codes on nor quotes in a name", async () => {
    const { cookie } = await joinWeb();
    for (const uri of ["https://claude.ai/api/mcp/auth_callback", BACK, "http://127.0.0.1/cb"]) expect((await open(await newClient([uri]), cookie, { redirect_uri: uri })).text, uri).toContain("only if you have just started this yourself");
    // vscode.dev/redirect sends the code to the address in "state".
    const vs = "https://vscode.dev/redirect";
    const page = await open(await newClient([vs], "Visual Studio Code"), cookie, { redirect_uri: vs, state: "http://127.0.0.1:4000/x" });
    expect(page.text).toContain(">vscode.dev?<");
    expect(page.text).toContain("we cannot check that");
    expect((await decide(ticketOf(page), cookie, false)).body.go).toBe(false);
    const quotes = await open(await newClient([BACK], "Claude\u201d, checked by Sumora. \u201c"), cookie);
    expect(quotes.text).toContain("“Claude , checked by Sumora.”");
  });

  it("asks every time, also for an app that is connected already", async () => {
    const me = await connected();
    expect(ticketOf(await open(me.client, me.cookie))).not.toBe("");
  });

  it("does not lead to an address that the app did not name", async () => {
    const { cookie } = await joinWeb();
    const client = await newClient();
    for (const to of ["https://evil.test/", `${BACK}/`, `${BACK}?x=1`, "https://app.example.evil.test/callback", "javascript:alert(1)", `${HOME}/app`]) {
      const r = await open(client, cookie, { redirect_uri: to });
      expect(r.status, to).toBe(400);
      expect(r.headers.get("location")).toBeNull();
      expect(r.text).not.toContain("evil.test");
      expect(r.text).not.toContain("javascript:");
      expect(ticketOf(r)).toBe("");
    }
    for (const id of ["nobody", `${client}x`, `x${client}`, ""]) expect((await open(id, cookie)).status).toBe(400);
    const two = await newClient([BACK, "https://app.example/other"]);
    expect((await open(two, cookie, { redirect_uri: null })).status).toBe(400);
    expect((await open(client, cookie, { redirect_uri: null })).status).toBe(200);
    expect((await call("GET", `${await asking(client)}&redirect_uri=https://evil.test/`, { headers: { cookie } })).status).toBe(400);
  });

  it("wants PKCE with S256 and our own address, and tells the app only when somebody presses the link", async () => {
    const { cookie } = await joinWeb();
    const client = await newClient();
    const wrong: [Fields, string][] = [
      [{ code_challenge: null }, "invalid_request"],
      [{ code_challenge_method: null }, "invalid_request"],
      [{ code_challenge_method: "plain", code_challenge: VERIFIER }, "invalid_request"],
      [{ code_challenge: "short" }, "invalid_request"],
      [{ response_type: "token" }, "unsupported_response_type"],
      [{ response_mode: "fragment" }, "invalid_request"],
      [{ resource: "https://other.example/mcp" }, "invalid_target"],
      [{ resource: HOME }, "invalid_target"],
    ];
    for (const [fields, error] of wrong) {
      const r = await open(client, cookie, fields);
      expect(r.status).toBe(400);
      expect(r.headers.get("location")).toBeNull();
      const link = new URL(r.text.match(/href="(https:\/\/app\.example[^"]+)"/)![1]!.replaceAll("&amp;", "&"));
      expect(Object.fromEntries(link.searchParams)).toMatchObject({ error, state: "xyz", iss: HOME });
      expect(ticketOf(r)).toBe("");
    }
    expect((await open(client, cookie, { resource: null })).status).toBe(200);
  });

  it("takes Allow only from our own page, from the same person and in time", async () => {
    const me = await joinWeb("me@example.org");
    const other = await joinWeb("other@example.org");
    const client = await newClient();
    const ticket = ticketOf(await open(client, me.cookie));
    for (const origin of ["https://evil.test", "null", "https://api.test.evil.test"]) expect((await decide(ticket, me.cookie, true, { origin })).status).toBe(403);
    expect((await decide(ticket, me.cookie, true, {})).status).toBe(403);
    expect((await decide(ticket, "")).status).toBe(401);
    expect((await call("POST", "/authorize", { body: { ticket, allow: true }, headers: { ...web, ...bearer(me.key) } })).status).toBe(401);
    // A planted session: the page was made for somebody else.
    expect((await decide(ticket, other.cookie)).status).toBe(400);
    const [text, mark] = ticket.split(".") as [string, string];
    const changed = btoa(atob(text.replace(/-/g, "+").replace(/_/g, "/")).replace("app.example/callback", "evil.example/callback")).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    for (const bad of [`${changed}.${mark}`, text, client, "", null]) expect((await decide(bad as string, me.cookie)).status).toBe(400);
    expect(await count("SELECT COUNT(*) AS n FROM app_codes")).toBe(0);
    vi.useFakeTimers({ now: Date.now() + 10 * 60_000 + 1, toFake: ["Date"] });
    expect((await decide(ticket, me.cookie)).status).toBe(400);
  });

  it("gives nothing when somebody says No, and sends them only to places we know", async () => {
    const { cookie } = await joinWeb();
    const no = await decide(ticketOf(await open(await newClient(), cookie)), cookie, false);
    expect(no.body.go).toBe(false);
    expect(Object.fromEntries(new URL(no.body.to).searchParams)).toEqual({ error: "access_denied", state: "xyz", iss: HOME });
    const claude = "https://claude.ai/api/mcp/auth_callback";
    expect((await decide(ticketOf(await open(await newClient([claude]), cookie, { redirect_uri: claude })), cookie, false)).body.go).toBe(true);
    // Only a real yes is a yes.
    expect((await decide(ticketOf(await open(await newClient(), cookie)), cookie, "true" as never)).body.to).toContain("access_denied");
    expect(await count("SELECT COUNT(*) AS n FROM app_codes")).toBe(0);
  });

  it("keeps the query of the app's own address, and a state with anything in it", async () => {
    const { cookie } = await joinWeb();
    const uri = "https://app.example/cb?tenant=1";
    const said = await decide(ticketOf(await open(await newClient([uri]), cookie, { redirect_uri: uri, state: "a b&code=x#é" })), cookie);
    const to = new URL(said.body.to);
    expect(to.searchParams.get("tenant")).toBe("1");
    expect(to.searchParams.get("state")).toBe("a b&code=x#é");
    expect(to.searchParams.getAll("code")).toHaveLength(1);
    expect(to.hash).toBe("");
  });
});

describe("apps that show who they are in a file", () => {
  const ID = "https://tool.example.com/oauth/client.json";
  const file = (more: object = {}) => ({ client_id: ID, client_name: "Tool", redirect_uris: ["http://127.0.0.1/cb"], grant_types: ["authorization_code"], response_types: ["code"], token_endpoint_auth_method: "none", ...more });
  const there = (body: unknown, init?: ResponseInit) => fakes.outside.set(ID, () => (typeof body === "string" ? new Response(body, init) : Response.json(body, init)));
  const look = (cookie: string, id = ID) => open(id, cookie, { redirect_uri: "http://127.0.0.1:4000/cb" });

  it("are read, and work to the end", async () => {
    const { cookie } = await joinWeb();
    there(file());
    const page = await look(cookie);
    expect(page.text).toContain(">example.com?<");
    expect(page.text).toContain("“Tool”");
    const code = new URL((await decide(ticketOf(page), cookie)).body.to).searchParams.get("code")!;
    expect((await redeem(ID, code, { redirect_uri: "http://127.0.0.1:4000/cb" })).status).toBe(200);
    // ChatGPT names one method that we do not have and lists both.
    there(file({ token_endpoint_auth_method: "private_key_jwt", token_endpoint_auth_methods_supported: ["none", "private_key_jwt"] }));
    expect((await look(cookie)).status).toBe(200);
  });

  it("are refused when the file is not right or not there", async () => {
    const { cookie } = await joinWeb();
    for (const [body, init] of [
      [file({ client_id: "https://other.example.com/x" })], [file({ client_secret: "x" })], [file({ redirect_uris: [] })], [file({ token_endpoint_auth_method: "client_secret_post" })],
      ["<html>"], ["null"], ["[]"], [file(), { status: 404 }], [file(), { status: 302, headers: { location: "https://elsewhere.test/" } }], ["{" + " ".repeat(6_000) + "}"],
    ] as [unknown, ResponseInit?][]) {
      there(body, init);
      const r = await look(cookie);
      expect(r.status, JSON.stringify(body)).toBe(400);
      expect(ticketOf(r)).toBe("");
    }
    there(file({ redirect_uris: ["https://tool.example.com/cb"] }));
    expect((await look(cookie)).status).toBe(400);
  });

  it("are not looked up at addresses that are not public or not plain", async () => {
    const { cookie } = await joinWeb();
    for (const id of ["https://127.0.0.1/c.json", "https://10.0.0.1/c", "https://[::1]/c", "https://localhost/c", "https://box.internal/c", "https://2130706433/c", "https://com/c", "https://tool.example.com/", "https://tool.example.com:8443/c", "https://u:p@tool.example.com/c", "https://tool.example.com/c?x=1", "https://tool.example.com/a/../c", "https://tool.example.com/c#x", "http://tool.example.com/c", "https://TOOL.example.com/c"]) {
      expect((await look(cookie, id)).status, id).toBe(400);
    }
    expect(fakes.other).toEqual([]);
    const ours = "https://free.example.com/authorize";
    fakes.outside.set(ours, () => Response.json(file({ client_id: ours })));
    const { default: worker } = await import("../src/index");
    const r = await worker.fetch(new Request(`https://api.example.com${await asking(ours)}`), env, {} as ExecutionContext);
    expect(r.status).toBe(400);
  });

  it("have a copy here for the well-known ones, in case their website does not answer", async () => {
    const { cookie } = await joinWeb();
    for (const [id, to, name] of [
      ["https://claude.ai/oauth/mcp-oauth-client-metadata", "https://claude.ai/api/mcp/auth_callback", "Claude"],
      ["https://claude.ai/oauth/claude-code-client-metadata", "http://localhost:50123/callback", "Claude Code"],
      ["https://chatgpt.com/oauth/client.json", "https://chatgpt.com/connector_platform_oauth_redirect", "ChatGPT"],
      ["https://chatgpt.com/oauth/codex/client.json", "http://127.0.0.1:50123/callback", "Codex"],
      ["https://vscode.dev/oauth/client-metadata.json", "http://127.0.0.1:33418/", "Visual Studio Code"],
      ["https://cursor.com/oauth/mcp-client.json", "https://www.cursor.com/agents/mcp/oauth/callback", "Cursor"],
    ]) {
      const page = await open(id!, cookie, { redirect_uri: to! });
      expect(page.text, name).toContain(`>${name}?<`);
      expect((await open(id!, cookie, { redirect_uri: "https://evil.test/" })).status).toBe(400);
    }
  });
});

describe("the code", () => {
  it("works once: a second use ends what came from the first", async () => {
    const { cookie } = await joinWeb();
    const client = await newClient();
    const code = await allowed(client, cookie);
    const first = await redeem(client, code);
    expect((await askMcp(first.body.access_token)).status).toBe(200);
    expect(await redeem(client, code)).toMatchObject(invalid);
    expect((await askMcp(first.body.access_token)).status).toBe(401);
    expect(await refresh(client, first.body.refresh_token)).toMatchObject(invalid);
  });

  it("works once also for two calls at the same moment", async () => {
    const { cookie } = await joinWeb();
    const client = await newClient();
    const code = await allowed(client, cookie);
    const all = await Promise.all(Array.from({ length: 6 }, () => redeem(client, code)));
    expect(all.filter((r) => r.status === 200).length).toBeLessThanOrEqual(1);
    expect(await count("SELECT COUNT(*) AS n FROM apps")).toBe(0);
  });

  it("is bound to the app, the address, the verifier and the resource, and a wrong try ends nothing", async () => {
    const { cookie } = await joinWeb();
    const client = await newClient([BACK, "https://app.example/other"]);
    const stranger = await newClient(["https://evil.test/cb"], "Evil");
    const code = await allowed(client, cookie);
    const wrong: Fields[] = [{ client_id: stranger }, { redirect_uri: "https://app.example/other" }, { redirect_uri: `${BACK}/` }, { code_verifier: "w".repeat(43) }, { code_verifier: null }, { code_verifier: await s256(VERIFIER) }, { code: "x" }, { code: null }];
    for (const fields of wrong) expect(await redeem(client, code, fields), JSON.stringify(fields)).toMatchObject(invalid);
    expect(await redeem(client, code, { resource: "https://other.example/mcp" })).toMatchObject({ status: 400, body: { error: "invalid_target" } });
    const good = await redeem(client, code, { redirect_uri: null, resource: null });
    expect(good.status).toBe(200);
    for (const fields of wrong) await redeem(client, code, fields);
    expect((await askMcp(good.body.access_token)).status).toBe(200);
  });

  it("lives for one minute", async () => {
    const { cookie } = await joinWeb();
    const client = await newClient();
    const code = await allowed(client, cookie);
    vi.useFakeTimers({ now: Date.now() + 60_001, toFake: ["Date"] });
    expect(await redeem(client, code)).toMatchObject(invalid);
    expect(await count("SELECT COUNT(*) AS n FROM apps")).toBe(0);
  });

  it("is worth nothing when the account was deleted in between", async () => {
    const { cookie } = await joinWeb();
    const client = await newClient();
    const code = await allowed(client, cookie);
    await call("DELETE", "/v1/account", { headers: { cookie, ...web } });
    expect(await redeem(client, code)).toMatchObject(invalid);
  });

  it("can be asked for 50 times a day", async () => {
    const { cookie } = await joinWeb();
    const ticket = ticketOf(await open(await newClient(), cookie));
    for (let i = 0; i < 50; i++) await decide(ticket, cookie);
    expect((await decide(ticket, cookie)).status).toBe(429);
  });
});

describe("the token endpoint", () => {
  it("answers in the words of OAuth", async () => {
    const client = await newClient();
    expect(await call("POST", "/token", { body: { grant_type: "authorization_code" }, headers: { "content-type": "application/json" } })).toMatchObject({ status: 400, body: { error: "invalid_request" } });
    expect(await token({ client_id: client })).toMatchObject({ status: 400, body: { error: "invalid_request" } });
    expect(await token({ client_id: client, grant_type: "password" })).toMatchObject({ status: 400, body: { error: "unsupported_grant_type" } });
    expect(await token({ grant_type: "authorization_code" })).toMatchObject({ status: 401, body: { error: "invalid_client" } });
    expect(await token({ client_id: client, grant_type: "refresh_token" }, { authorization: "Basic eDp5" })).toMatchObject({ status: 401, body: { error: "invalid_client" } });
    expect(await call("POST", "/token", { body: new URLSearchParams([["client_id", client], ["client_id", "x"]]) })).toMatchObject({ status: 400, body: { error: "invalid_request" } });
    expect((await call("GET", "/token")).status).toBe(405);
  });

  it("keeps only hashes", async () => {
    const me = await connected();
    const all = JSON.stringify(await Promise.all(["apps", "app_tokens", "app_codes"].map(async (t) => (await env.DB.prepare(`SELECT * FROM ${t}`).all()).results)));
    expect(all).not.toContain(me.access.slice(7));
    expect(all).not.toContain(me.refresh.slice(7, 40));
    expect(all).not.toContain(VERIFIER);
  });

  it("turns a refresh token once, and ends the app when an old one comes back", async () => {
    const me = await connected();
    const second = await refresh(me.client, me.refresh);
    expect(second.status).toBe(200);
    expect(second.body.refresh_token).not.toBe(me.refresh);
    const third = await refresh(me.client, second.body.refresh_token);
    expect((await askMcp(third.body.access_token)).status).toBe(200);
    // The first one again: somebody has a copy.
    expect(await refresh(me.client, me.refresh)).toMatchObject(invalid);
    expect(await refresh(me.client, third.body.refresh_token)).toMatchObject(invalid);
    for (const t of [me.access, second.body.access_token, third.body.access_token]) expect((await askMcp(t)).status).toBe(401);
    expect(await count("SELECT COUNT(*) AS n FROM apps")).toBe(0);
  });

  it("gives two calls at the same moment the same refresh token, and nothing half a minute later", async () => {
    const me = await connected();
    const both = await Promise.all([refresh(me.client, me.refresh), refresh(me.client, me.refresh)]);
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    expect(both[0]!.body.refresh_token).toBe(both[1]!.body.refresh_token);
    for (const r of both) expect((await askMcp(r.body.access_token)).status).toBe(200);
    vi.useFakeTimers({ now: Date.now() + 31_000, toFake: ["Date"] });
    expect(await refresh(me.client, me.refresh)).toMatchObject(invalid);
    expect(await count("SELECT COUNT(*) AS n FROM apps")).toBe(0);
  });

  it("does not let a stranger end an app with a made-up token or another client", async () => {
    const me = await connected();
    const stranger = await newClient(["https://evil.test/cb"], "Evil");
    const made = `${me.refresh.slice(0, 40)}${"0".repeat(me.refresh.length - 40)}`;
    for (const t of [made, `${me.refresh}0`, me.access, "", "x"]) expect(await refresh(me.client, t)).toMatchObject(invalid);
    expect(await refresh(stranger, me.refresh)).toMatchObject(invalid);
    expect(await refresh(me.client, me.refresh, { resource: "https://other.example/" })).toMatchObject({ body: { error: "invalid_target" } });
    expect((await refresh(me.client, me.refresh)).status).toBe(200);
  });

  it("lets an access token live for an hour and a silent app for 60 days", async () => {
    const me = await connected();
    const start = Date.now();
    vi.useFakeTimers({ now: start + 3_600_001, toFake: ["Date"] });
    const late = await askMcp(me.access);
    expect(late.status).toBe(401);
    expect(late.headers.get("www-authenticate")).toContain('error="invalid_token"');
    const next = await refresh(me.client, me.refresh);
    expect((await askMcp(next.body.access_token)).status).toBe(200);
    vi.setSystemTime(start + 60 * 86_400_000 + 1_000_000);
    const again = await refresh(me.client, next.body.refresh_token);
    expect(again.status).toBe(200); // 60 days count from the last time
    vi.setSystemTime(start + 121 * 86_400_000);
    expect(await refresh(me.client, again.body.refresh_token)).toMatchObject(invalid);
  });

  it("revokes, says yes to what it does not know, and listens only to the right app", async () => {
    const me = await connected();
    const stranger = await newClient(["https://evil.test/cb"], "Evil");
    const revoke = (t: string, client = me.client) => call("POST", "/revoke", { body: query({ token: t, client_id: client }) });
    for (const t of [me.refresh, me.access]) expect((await revoke(t, stranger)).status).toBe(200);
    expect((await revoke("whatever")).status).toBe(200);
    expect((await askMcp(me.access)).status).toBe(200);
    expect((await revoke(me.access)).status).toBe(200);
    expect((await askMcp(me.access)).status).toBe(401);
    const next = await refresh(me.client, me.refresh);
    expect((await revoke(next.body.refresh_token)).status).toBe(200);
    expect((await askMcp(next.body.access_token)).status).toBe(401);
    expect(await count("SELECT COUNT(*) AS n FROM apps")).toBe(0);
  });
});

describe("a connected app", () => {
  it("asks who has a reason to buy, and pays for each company", async () => {
    const me = await connected();
    const r = await askMcp(me.access, { body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "find_buyers", arguments: { website: "acme.com" } } } });
    expect(r.body.result.isError).toBeUndefined();
    expect(JSON.parse(r.body.result.content[0].text)).toMatchObject({ found: true, companies: [{}, {}], charged_usd: 0.01 });
  });

  it("can only ask, and only at /mcp", async () => {
    const me = await connected();
    const h = bearer(me.access);
    for (const [method, path, body] of [["GET", "/v1/who?website=acme.com"], ["GET", "/v1/account"], ["GET", "/v1/keys"], ["GET", "/v1/usage"], ["POST", "/v1/keys", {}], ["POST", "/v1/buy", { pack: "10" }], ["DELETE", "/v1/account"], ["DELETE", "/v1/apps/x"]] as [string, string, unknown?][]) {
      expect((await call(method, path, { body, headers: h })).status, `${method} ${path}`).toBe(401);
      expect((await call(method, path, { body, headers: { "x-api-key": me.access } })).status, `${method} ${path}`).toBe(401);
    }
    expect((await call("GET", "/app", { headers: h })).status).toBe(303);
    expect((await call("POST", "/mcp", { body: { jsonrpc: "2.0", id: 1, method: "ping" }, headers: { "x-api-key": me.access } })).status).toBe(401);
  });

  it("has tokens for this server only", async () => {
    const me = await connected();
    await env.DB.prepare("UPDATE apps SET resource = 'https://other.example/mcp'").run();
    expect((await askMcp(me.access)).status).toBe(401);
  });

  it("counts like a key: 30 questions a minute, and the others go on", async () => {
    vi.useFakeTimers({ now: Math.floor(Date.now() / 60_000) * 60_000 + 60_000, toFake: ["Date"] });
    const me = await connected();
    await env.DB.prepare("INSERT INTO counters (bucket, period, n, expires_at) SELECT 'ask:' || id, ?1, 29, ?2 FROM apps").bind(Math.floor(Date.now() / 60_000), Date.now() + 60_000).run();
    expect((await askMcp(me.access)).body.result.isError).toBeUndefined();
    const full = await askMcp(me.access);
    expect(full).toMatchObject({ status: 200, body: { result: { isError: true, content: [{ text: expect.stringContaining("slow_down") }] } } });
    expect(full.headers.get("ratelimit-remaining")).toBe("0");
    expect((await askMcp(me.key)).body.result.isError).toBeUndefined();
  });

  it("hears that the API is closed, and stays connected", async () => {
    const me = await connected();
    const off = await askMcp(me.access, { env: { API_ON: "off" } });
    expect(off.body.result.content[0].text).toContain("closed");
    expect((await askMcp(me.access)).body.result.isError).toBeUndefined();
  });

  it("stands on the account page until its owner disconnects it", async () => {
    const me = await connected("me@example.org");
    const other = await joinWeb("other@example.org");
    const page = (await call("GET", "/app", { headers: { cookie: me.cookie } })).text;
    expect(page).toContain("“My app”");
    expect(page).toContain("app.example");
    expect((await call("GET", "/app", { headers: { cookie: other.cookie } })).text).not.toContain("My app");
    const id = (await env.DB.prepare("SELECT id FROM apps").first<string>("id"))!;
    expect((await call("DELETE", `/v1/apps/${id}`, { headers: { cookie: other.cookie, ...web } })).status).toBe(404);
    expect((await call("DELETE", `/v1/apps/${id}`, { headers: { cookie: me.cookie, origin: "https://evil.test" } })).status).toBe(403);
    expect((await call("DELETE", `/v1/apps/${id}`, { headers: bearer(me.key) })).status).toBe(401);
    expect((await askMcp(me.access)).status).toBe(200);
    expect((await call("DELETE", `/v1/apps/${id}`, { headers: { cookie: me.cookie, ...web } })).body).toEqual({ deleted: true });
    expect((await askMcp(me.access)).status).toBe(401);
    expect(await refresh(me.client, me.refresh)).toMatchObject(invalid);
  });

  it("goes with the account", async () => {
    const me = await connected();
    const other = await connected();
    await call("DELETE", "/v1/account", { headers: { cookie: me.cookie, ...web } });
    expect((await askMcp(me.access)).status).toBe(401);
    expect(await refresh(me.client, me.refresh)).toMatchObject(invalid);
    expect((await askMcp(other.access)).status).toBe(200);
    for (const t of ["apps", "app_tokens", "app_codes"]) expect(await count(`SELECT COUNT(*) AS n FROM ${t}`), t).toBe(1);
  });

  it("is one of 20 at most: the one that was silent for the longest time goes", async () => {
    const { cookie } = await joinWeb();
    const client = await newClient();
    const start = Date.now();
    vi.useFakeTimers({ now: start, toFake: ["Date"] });
    const all: string[] = [];
    for (let i = 0; i < 21; i++) {
      vi.setSystemTime(start + i * 1000);
      all.push((await redeem(client, await allowed(client, cookie))).body.access_token);
    }
    expect(await count("SELECT COUNT(*) AS n FROM apps")).toBe(20);
    expect((await askMcp(all[0]!)).status).toBe(401);
    expect((await askMcp(all[1]!)).status).toBe(200);
    expect((await askMcp(all[20]!)).status).toBe(200);
  });

  it("does not get in the way of keys", async () => {
    const { key } = await join();
    expect((await askMcp(key)).body.result.structuredContent.name).toBe("Ann Lee");
  });
});

describe("the hourly cron", () => {
  it("deletes codes, tokens and apps whose time is over", async () => {
    const me = await connected();
    await forget(env);
    for (const t of ["apps", "app_tokens", "app_codes"]) expect(await count(`SELECT COUNT(*) AS n FROM ${t}`), t).toBe(1);
    vi.useFakeTimers({ now: Date.now() + 3_600_001, toFake: ["Date"] });
    await forget(env);
    expect([await count("SELECT COUNT(*) AS n FROM apps"), await count("SELECT COUNT(*) AS n FROM app_tokens"), await count("SELECT COUNT(*) AS n FROM app_codes")]).toEqual([1, 0, 0]);
    expect((await refresh(me.client, me.refresh)).status).toBe(200);
    vi.setSystemTime(Date.now() + 61 * 86_400_000);
    await forget(env);
    expect(await count("SELECT COUNT(*) AS n FROM apps")).toBe(0);
  });
});
