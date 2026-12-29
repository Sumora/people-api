import { Validator, dereference } from "@cfworker/json-schema";
import { describe, expect, it, vi } from "vitest";
import { ROUTES } from "../src/index";
import { openapi } from "../src/openapi";
import { READ_FIRST } from "../src/words";
import { NOBODY, NO_BUYERS, NO_FACTS, NO_NEWS, HOME, SHOP, ask, askFor, bearer, call, count, env, elsewhere, fakes, joinWeb, lastCode, setCredit, web, type Said } from "./help";

const spec = openapi(env, HOME);
type Op = { responses: Record<string, { content: { "application/json": { schema: object } } }> };

/** Holds a real answer against the description. */
function fits(method: string, path: string, said: Said): void {
  const op = (spec.paths as unknown as Record<string, Record<string, Op>>)[path]![method.toLowerCase()]!;
  const response = op.responses[said.status];
  expect(response, `${method} ${path} answered ${said.status}, which is not described`).toBeDefined();
  const schema = { ...response!.content["application/json"].schema, components: spec.components } as never;
  const v = new Validator(schema, "2020-12", false).validate(said.body);
  expect(v.errors.map((e) => `${e.instanceLocation} ${e.error}`), `${method} ${path} ${said.status} ${said.text}`).toEqual([]);
}

describe("openapi.json", () => {
  it("describes every address under /v1 and no other", () => {
    const described = Object.entries(spec.paths).flatMap(([p, ops]) => Object.keys(ops).map((m) => `${m.toUpperCase()} ${p.replace("{id}", ":id")}`));
    expect(described.sort()).toEqual(Object.keys(ROUTES).filter((r) => r.includes(" /v1/")).sort());
    expect(() => dereference(spec as never)).not.toThrow();
  });

  it("is true: real answers and real errors fit", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    fits("POST", "/v1/signup", await call("POST", "/v1/signup", { body: { email: "a@example.org" }, headers: { ...elsewhere(), ...web } }));
    const v = await call("POST", "/v1/signup/verify", { body: { email: "a@example.org", code: lastCode() }, headers: { ...elsewhere(), ...web } });
    fits("POST", "/v1/signup/verify", v);
    const key = v.body.api_key as string;
    const cookie = v.headers.get("set-cookie")!.split(";")[0]!;
    fits("POST", "/v1/signup", await call("POST", "/v1/signup", { body: { email: "a@example.org" }, headers: elsewhere() })); // 429
    fits("POST", "/v1/signup/verify", await call("POST", "/v1/signup/verify", { body: { email: "a@example.org", code: "1" } }));

    fits("GET", "/v1/who", await ask(key));
    fits("GET", "/v1/who", await ask(key)); // kept
    fakes.finder = () => NOBODY;
    fits("GET", "/v1/who", await ask(key, "b.com"));
    fits("GET", "/v1/who", await ask(key, "c.com", { env: { POOL_USD_PER_DAY: "0" } }));
    fits("GET", "/v1/who", await ask(key, "nope"));
    fits("GET", "/v1/who", await ask("nope"));
    fits("GET", "/v1/who", await ask(key, "c.com", { env: { PRICE_WHO_MICRO: "x" } }));
    fits("GET", "/v1/who", await ask(key, "c.com", { env: { API_ON: "off" } }));
    await ask(key, "d.com", { headers: { "idempotency-key": "1" } });
    fits("GET", "/v1/who", await ask(key, "e.com", { headers: { "idempotency-key": "1" } }));
    const post = (body: unknown, headers: Record<string, string> = bearer(key)) => call("POST", "/v1/who", { body, headers });
    fits("POST", "/v1/who", await post({ website: "acme.com", company: "Acme", country: "US", fresh: true }));
    fits("POST", "/v1/who", await post({ website: "x".repeat(11_000) }));
    fits("POST", "/v1/who", await post({ website: "acme.com" }, { cookie }));

    fakes.reset();
    for (const kind of ["company", "signals", "buyers"] as const) {
      fits("GET", `/v1/${kind}`, await askFor(kind, key));
      fits("POST", `/v1/${kind}`, await call("POST", `/v1/${kind}`, { body: { website: "acme.com" }, headers: bearer(key) }));
      fits("GET", `/v1/${kind}`, await askFor(kind, key, "nope"));
    }
    fits("POST", "/v1/signals", await call("POST", "/v1/signals", { body: { website: "acme.com", days: 0 }, headers: bearer(key) }));
    fits("POST", "/v1/buyers", await call("POST", "/v1/buyers", { body: { website: "acme.com", days: 31 }, headers: bearer(key) }));
    fakes.finder = (_, path) => (path === "/company" ? NO_FACTS : path === "/buyers" ? NO_BUYERS : NO_NEWS);
    fits("GET", "/v1/company", await askFor("company", key, "b.com"));
    fits("GET", "/v1/signals", await askFor("signals", key, "b.com"));
    fits("GET", "/v1/buyers", await askFor("buyers", key, "b.com"));
    fits("GET", "/v1/company", await askFor("company", key, "c.com", { env: { FREE_MISSES_PER_DAY: "0" } }));

    fits("GET", "/v1/account", await call("GET", "/v1/account", { headers: bearer(key) }));
    fits("GET", "/v1/usage", await call("GET", "/v1/usage", { headers: bearer(key) }));
    fits("GET", "/v1/keys", await call("GET", "/v1/keys", { headers: bearer(key) }));
    fits("POST", "/v1/keys", await call("POST", "/v1/keys", { body: { name: "x" }, headers: bearer(key) }));
    const made = await call("POST", "/v1/keys", { body: { name: "x" }, headers: { cookie, ...web } });
    fits("POST", "/v1/keys", made);
    fits("DELETE", "/v1/keys/{id}", await call("DELETE", `/v1/keys/${made.body.id}`, { headers: bearer(key) }));
    fits("DELETE", "/v1/keys/{id}", await call("DELETE", `/v1/keys/${made.body.id}`, { headers: { cookie, ...web } }));
    fits("DELETE", "/v1/keys/{id}", await call("DELETE", `/v1/keys/${made.body.id}`, { headers: { cookie, ...web } }));
    fits("DELETE", "/v1/apps/{id}", await call("DELETE", "/v1/apps/x", { headers: bearer(key) }));
    fits("DELETE", "/v1/apps/{id}", await call("DELETE", "/v1/apps/x", { headers: { cookie, ...web } }));
    fits("POST", "/v1/remove", await call("POST", "/v1/remove", { body: { website: "acme.com", name: "Ann Lee", email: "a@example.org" } }));
    fits("POST", "/v1/remove", await call("POST", "/v1/remove", { body: {} }));
    fits("POST", "/v1/buy", await call("POST", "/v1/buy", { body: { pack: "10" }, headers: bearer(key), env: SHOP }));
    fits("POST", "/v1/buy", await call("POST", "/v1/buy", { body: { pack: "10" }, headers: bearer(key) }));
    fits("POST", "/v1/buy", await call("POST", "/v1/buy", { body: { pack: "x" }, headers: bearer(key), env: SHOP }));
    fits("GET", "/v1/purchases", await call("GET", "/v1/purchases", { headers: bearer(key) }));
    await setCredit(0);
    fits("GET", "/v1/who", await ask(key));
    fits("DELETE", "/v1/account", await call("DELETE", "/v1/account", { headers: bearer(key) }));
    fits("DELETE", "/v1/account", await call("DELETE", "/v1/account", { headers: { cookie, ...web } }));
    fits("POST", "/v1/signout", await call("POST", "/v1/signout", { headers: web }));
  });
});

const PAGES = ["/", "/start", "/docs", "/terms", "/privacy", "/remove"];

describe("pages", () => {
  it("are all there, with strict headers and nothing from other servers", async () => {
    for (const p of [...PAGES, "/nothing-here"]) {
      const r = await call("GET", p);
      expect(r.status, p).toBe(p === "/nothing-here" ? 404 : 200);
      expect(r.headers.get("content-security-policy")).toMatch(/^default-src 'none'; style-src 'self'; script-src 'self';/);
      expect(r.headers.get("x-content-type-options")).toBe("nosniff");
      expect(r.headers.get("referrer-policy")).toBe("same-origin");
      expect(r.text).not.toMatch(/ style=| on[a-z]+="|<script(?![^>]* src="\/static\/)/);
      for (const m of r.text.matchAll(/<(?:script|link|img)[^>]*(?:src|href)="([^"]+)"/g)) expect(m[1], p).toMatch(new RegExp(`^(/static/|${HOME})`));
      expect(r.text.match(/<h1/g), p).toHaveLength(1);
      expect(r.text).not.toMatch(/undefined|\[object|null</);
    }
  });

  it("tell the short way first: add the address and sign in", async () => {
    for (const p of ["/docs", "/llms.txt", "/start"]) {
      const { text } = await call("GET", p);
      expect(text, p).toContain(`claude mcp add --transport http sumora ${HOME}/mcp`);
      expect(text, p).toContain("codex mcp login sumora");
    }
    const { text } = await call("GET", "/docs");
    expect(text.indexOf("You need no key")).toBeLessThan(text.indexOf('id="with-key"'));
    expect(text).toContain('http_headers = { Authorization = "Bearer YOUR_KEY" }');
  });

  it("give a picture to whoever shares a public page, and none for the others", async () => {
    for (const p of PAGES) expect((await call("GET", p)).text, p).toContain(`<meta property="og:image" content="${HOME}/static/share.png">`);
    expect((await call("GET", "/nothing-here")).text).not.toContain("og:image");
    expect((await call("GET", "/app", { headers: { cookie: (await joinWeb()).cookie } })).text).not.toContain("og:image");
  });

  it("hold no key: the script puts it there", async () => {
    const me = await joinWeb();
    for (const p of ["/start", "/app"]) expect((await call("GET", p, { headers: { cookie: me.cookie } })).text, p).not.toMatch(/ppl_live_[A-Za-z0-9]/);
  });

  it("link only to addresses and places that exist", async () => {
    const all = new Map<string, string>();
    for (const p of PAGES) all.set(p, (await call("GET", p, { env: SHOP })).text);
    all.set("/app", (await call("GET", "/app", { headers: { cookie: (await joinWeb()).cookie }, env: SHOP })).text);
    for (const [p, text] of all) {
      for (const [, href] of text.matchAll(/href="([^"]+)"/g)) {
        const [path, hash] = href!.split("#");
        if (/^(https?:|mailto:|\/static\/)/.test(href!)) continue;
        expect(ROUTES[`GET ${path || p}`], `${p} links to ${href}`).toBeDefined();
        if (hash) expect(all.get(path || p) ?? "", `${p} links to ${href}`).toContain(`id="${hash}"`);
      }
    }
  });

  it("explain every error the code can give", async () => {
    const docs = (await call("GET", "/docs")).text;
    for (const code of ["bad_request", "not_a_website", "no_key", "bad_key", "credit_used_up", "origin", "not_found", "wrong_method", "still_running", "too_many_keys", "too_big", "other_question", "slow_down", "our_mistake", "try_again", "free_pool_empty", "free_misses_used_up", "free_share_used_up", "search_key_refused", "bad_signature", "disputed", "shop_closed", "closed"]) expect(docs).toContain(`id="error-${code}"`);
    const r = await call("GET", "/v1/nothing");
    expect(r.body).toEqual({ error: "not_found", message: "There is nothing at this address.", docs: `${HOME}/docs#error-not_found` });
    expect(await call("PUT", "/v1/who")).toMatchObject({ status: 405, body: { error: "wrong_method" } });
    expect((await call("HEAD", "/v1/who?website=acme.com")).status).toBe(405);
  });

  it("give machines their files", async () => {
    for (const p of ["/llms.txt", "/SKILL.md", "/robots.txt"]) {
      const r = await call("GET", p);
      expect(r.status).toBe(200);
      expect(r.text).toContain(HOME);
    }
    expect((await call("GET", "/openapi.json")).body.openapi).toBe("3.1.0");
    expect((await call("GET", "/llms.txt")).text).toContain("1 cent when");
  });

  it("show an account only to its owner, escaped and never stored on the way", async () => {
    expect((await call("GET", "/app")).status).toBe(303);
    const me = await joinWeb("a@example.org");
    await call("POST", "/v1/keys", { body: { name: '<img src=x onerror="alert(1)">' }, headers: { cookie: me.cookie, ...web } });
    await ask(me.key);
    const r = await call("GET", "/app", { headers: { cookie: me.cookie } });
    expect(r.text).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    expect(r.text).not.toContain("<img src=x");
    expect(r.text).toContain("$0.98");
    expect(r.text).not.toContain("a@example.org");
    expect(r.text).not.toContain(me.key);
    expect(r.headers.get("cache-control")).toBe("no-store");
  });

  it("take every price from the vars, and keep to plain words", async () => {
    const others = { ...SHOP, PRICE_WHO_MICRO: "70000", PRICE_COMPANY_MICRO: "80000", PRICE_SIGNALS_MICRO: "90000", PRICE_BUYERS_MICRO: "110000", OWN_KEY_PRICE_MICRO: "6000" };
    const { cookie } = await joinWeb();
    for (const p of [...PAGES, "/app", "/llms.txt", "/SKILL.md", "/openapi.json"]) {
      const { text } = await call("GET", p, { env: others, headers: { cookie } });
      expect(text, p).not.toMatch(/\b(1 cent|2 cents|0\.5 cents|half a cent)\b|"charged_usd": 0\.0[12]\b/);
      if (!["/start", "/remove", "/privacy"].includes(p)) for (const price of ["7 cents", "8 cents", "9 cents", "11 cents"]) expect(text, p).toContain(price);
      expect(text, p).not.toMatch(/\u2014|\p{Extended_Pictographic}|\b(cheapest|fastest|best)\b/iu);
      expect(text, p).not.toMatch(/People API is made|one tool\b/);
    }
    expect((await call("GET", "/", { env: SHOP })).text).not.toMatch(/exa\b|linkup|tavily/i);
    expect((await call("GET", "/")).text).toContain(`Read ${HOME}/llms.txt and set it up for me`);
  });

  it("say who we are, without a street", async () => {
    for (const p of ["/terms", "/privacy"]) expect((await call("GET", p)).text).toContain("Sumora, India");
  });
});

describe("what is said about buyers", () => {
  const PLACES = ["/", "/docs", "/start", "/privacy", "/llms.txt", "/openapi.json", "/SKILL.md"];

  it("they may need it: nobody says that they do", async () => {
    let read = 0;
    for (const p of PLACES) {
      const r = await call("GET", p);
      if (r.status !== 200) continue;
      read++;
      expect(r.text, p).not.toMatch(/makes? them need|(?<!may )\bneed(?:s|ed)? (?:now )?(?:it now|what (?:you|the seller) sells?)/i);
    }
    expect(read).toBeGreaterThan(4);
  });

  it("the docs, the description and the tool say that the reason is our conclusion", async () => {
    for (const p of ["/docs", "/openapi.json", "/llms.txt"]) expect((await call("GET", p)).text, p).toContain(READ_FIRST);
    const tools = await call("POST", "/mcp", { body: { jsonrpc: "2.0", id: 1, method: "tools/list" } });
    expect(tools.text).toContain(READ_FIRST);
  });

  it("a link can contain the name of a person, and no page says otherwise", async () => {
    for (const p of [...PLACES, "/remove"]) expect((await call("GET", p)).text, p).not.toMatch(/No names of people|names of people out of these rows/);
    for (const p of ["/docs", "/privacy", "/openapi.json"]) expect((await call("GET", p)).text, p).toMatch(/can contain (?:the name of a person|a name|one)/);
  });
});

it("going back to a version without buyers: the lines in DEPLOY.md leave nothing that it cannot read", async () => {
  const [, sql] = (env as unknown as { DEPLOY_MD: string }).DEPLOY_MD.match(/\*\*Go back:\*\*.*\$RUN "([^"]*buyers[^"]*)"/)!;
  const { key } = await joinWeb();
  await askFor("who", key);
  await askFor("buyers", key);
  await env.DB.prepare("INSERT INTO events (id, state, body, created_at, expires_at) VALUES ('a:funding', 'in', '{}', 0, 0)").run();
  await env.DB.exec(sql!);
  for (const t of ["events", "sellers", "questions WHERE kind = 'buyers'"]) expect(await count(`SELECT COUNT(*) AS n FROM ${t}`), t).toBe(0);
  expect(await count("SELECT COUNT(*) AS n FROM questions")).toBe(1);
});
