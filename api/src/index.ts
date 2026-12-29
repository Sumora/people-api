import * as accounts from "./accounts";
import { ask, questionOf } from "./ask";
import { register } from "./clients";
import { runCron } from "./cron";
import { usd, type Ctx, type Env } from "./env";
import { randomText } from "./crypto";
import { ApiError, closed, errorBody, json, line, readObject, refuseOtherSites } from "./http";
import { googleBack, toGoogle } from "./google";
import type { KindName } from "./kinds";
import { leaveOut } from "./leftout";
import { limitAsks } from "./limits";
import { llmsTxt, robotsTxt, skillMd } from "./machine";
import { mcp } from "./mcp";
import * as oauth from "./oauth";
import { openapi } from "./openapi";
import * as pages from "./pages";
import { mayTry, tryOut } from "./try";
import { buy, dodoHook, listPurchases } from "./shop";

export { Finder } from "./finder";

interface Route {
  /** Answers with JSON errors instead of a page. */
  api: boolean;
  /** Keeps working with API_ON="off": reading, leaving, and everything that is somebody's right. */
  always?: boolean;
  run: (c: Ctx, id: string) => Promise<Response> | Response;
}

const text = (body: string, type: string) => new Response(body, { headers: { "content-type": `${type}; charset=utf-8`, "cache-control": "public, max-age=3600" } });

const question = (kind: KindName) => async (c: Ctx): Promise<Response> => {
  // Plain reading with a cookie would cost the visitor money, so here a cookie needs our own page.
  const by = await accounts.caller(c, { asks: true });
  await limitAsks(c, by);
  const input = c.req.method === "GET" ? Object.fromEntries(c.url.searchParams) : { ...Object.fromEntries(c.url.searchParams), ...(await readObject(c.req)) };
  const q = questionOf(c.env, kind, input, c.req.headers);
  return json(200, await ask(c, by.accountId, q, c.req.headers.get("idempotency-key")?.trim()));
};

/** "METHOD /path". A path may end in /:id. */
export const ROUTES: Record<string, Route> = {
  "GET /v1/who": { api: true, run: question("who") },
  "POST /v1/who": { api: true, run: question("who") },
  "GET /v1/company": { api: true, run: question("company") },
  "POST /v1/company": { api: true, run: question("company") },
  "GET /v1/signals": { api: true, run: question("signals") },
  "POST /v1/signals": { api: true, run: question("signals") },
  "GET /v1/buyers": { api: true, run: question("buyers") },
  "POST /v1/buyers": { api: true, run: question("buyers") },

  // Both keep working when the API is off, but only for people who have an account: they must get in to delete it.
  "POST /v1/signup": {
    api: true,
    always: true,
    run: async (c) => {
      refuseOtherSites(c);
      return json(202, { message: await accounts.signup(c, await readObject(c.req)) });
    },
  },
  "POST /v1/signup/verify": {
    api: true,
    always: true,
    run: async (c) => {
      refuseOtherSites(c);
      const v = await accounts.verify(c, await readObject(c.req));
      if (c.req.headers.has("origin")) await accounts.startSession(c, v.accountId);
      return json(200, { api_key: v.apiKey, credit_usd: usd(v.creditMicro), new_account: v.isNew });
    },
  },
  "POST /v1/signout": {
    api: true,
    always: true,
    run: async (c) => {
      refuseOtherSites(c);
      await accounts.endSession(c);
      return json(200, { signed_out: true });
    },
  },

  "GET /v1/account": { api: true, always: true, run: async (c) => json(200, await accounts.accountInfo(c.env, (await accounts.caller(c, { cookieReads: true })).accountId)) },
  "DELETE /v1/account": {
    api: true,
    always: true,
    run: async (c) => {
      await accounts.deleteAccount(c, (await accounts.caller(c, { sessionOnly: true })).accountId);
      return json(200, { deleted: true });
    },
  },
  "GET /v1/usage": { api: true, always: true, run: async (c) => json(200, { questions: await accounts.lastQuestions(c.env, (await accounts.caller(c, { cookieReads: true })).accountId) }) },
  "GET /v1/keys": { api: true, always: true, run: async (c) => json(200, { keys: await accounts.listKeys(c.env, (await accounts.caller(c, { cookieReads: true })).accountId) }) },
  "POST /v1/keys": {
    api: true,
    run: async (c) => {
      const by = await accounts.caller(c, { sessionOnly: true });
      const { name } = await readObject(c.req);
      return json(201, await accounts.makeKey(c.env, by.accountId, line(name, "name", 60) ?? "Key"));
    },
  },
  "DELETE /v1/keys/:id": {
    api: true,
    always: true,
    run: async (c, id) => {
      await accounts.deleteKey(c.env, await accounts.caller(c), id);
      return json(200, { deleted: true });
    },
  },

  // Apps that somebody signed in to. They can only ask, at /mcp, so taking them away needs our own page.
  "DELETE /v1/apps/:id": {
    api: true,
    always: true,
    run: async (c, id) => {
      await oauth.endApp(c.env, (await accounts.caller(c, { sessionOnly: true })).accountId, id);
      return json(200, { deleted: true });
    },
  },

  "POST /v1/buy": {
    api: true,
    run: async (c) => {
      const by = await accounts.caller(c);
      return json(201, await buy(c, by, await readObject(c.req)));
    },
  },
  "GET /v1/purchases": { api: true, always: true, run: async (c) => json(200, { purchases: await listPurchases(c.env, (await accounts.caller(c, { cookieReads: true })).accountId) }) },
  // Dodo Payments tells us here what was paid and what was given back.
  "POST /hooks/dodo": { api: true, always: true, run: async (c) => json(200, await dodoHook(c)) },

  "POST /v1/remove": {
    api: true,
    always: true,
    run: async (c) => {
      refuseOtherSites(c);
      const { website } = await leaveOut(c, await readObject(c.req));
      return json(200, { left_out: true, website });
    },
  },

  "POST /mcp": { api: true, always: true, run: mcp },

  // Signing in to /mcp without a key (OAuth). Some apps ask for the first file with the path, some without.
  "GET /.well-known/oauth-protected-resource/mcp": { api: true, always: true, run: (c) => json(200, oauth.resourceMetadata(c)) },
  "GET /.well-known/oauth-protected-resource": { api: true, always: true, run: (c) => json(200, oauth.resourceMetadata(c)) },
  "GET /.well-known/oauth-authorization-server": { api: true, always: true, run: (c) => json(200, oauth.serverMetadata(c)) },
  "POST /register": { api: true, always: true, run: async (c) => json(201, await register(c)) },
  "GET /authorize": { api: false, always: true, run: oauth.authorize },
  "POST /authorize": { api: true, always: true, run: async (c) => json(200, await oauth.decide(c)) },
  "POST /token": { api: true, always: true, run: async (c) => json(200, await oauth.token(c)) },
  "POST /revoke": { api: true, always: true, run: oauth.revoke },
  "POST /signin/google": { api: true, always: true, run: async (c) => json(200, await toGoogle(c)) },
  "GET /signin/google/callback": { api: false, always: true, run: googleBack },

  // The box on the page: one question without a key.
  "POST /try": { api: true, run: tryOut },
  "OPTIONS /try": { api: true, always: true, run: mayTry },

  "GET /": { api: false, always: true, run: (c) => (c.env.HOME_URL ? new Response(null, { status: 302, headers: { location: c.env.HOME_URL } }) : pages.home(c)) },
  "GET /benchmark": { api: false, always: true, run: () => new Response(null, { status: 302, headers: { location: "https://trysumora.com/benchmark" } }) },
  "GET /start": { api: false, always: true, run: pages.start },
  "GET /app": { api: false, always: true, run: pages.app },
  "GET /docs": { api: false, always: true, run: pages.docs },
  "GET /terms": { api: false, always: true, run: pages.terms },
  "GET /privacy": { api: false, always: true, run: pages.privacy },
  "GET /remove": { api: false, always: true, run: pages.remove },
  "POST /remove": { api: false, always: true, run: pages.removeSent },

  "GET /llms.txt": { api: false, always: true, run: (c) => text(llmsTxt(c), "text/plain") },
  "GET /SKILL.md": { api: false, always: true, run: (c) => text(skillMd(c), "text/markdown") },
  "GET /robots.txt": { api: false, always: true, run: (c) => text(robotsTxt(c), "text/plain") },
  "GET /openapi.json": { api: true, always: true, run: (c) => text(JSON.stringify(openapi(c.env, c.url.origin), null, 2), "application/json") },
};

function find(method: string, path: string): { route: Route; id: string } | { allow: string[] } {
  // HEAD only for pages: a HEAD of a question would cost money and show nothing.
  const m = method === "HEAD" && !path.startsWith("/v1") ? "GET" : method;
  const own = ROUTES[`${m} ${path}`];
  if (own && !path.includes(":")) return { route: own, id: "" };
  const cut = path.lastIndexOf("/");
  const withId = ROUTES[`${m} ${path.slice(0, cut)}/:id`];
  if (withId && path.length > cut + 1) return { route: withId, id: path.slice(cut + 1) };
  return { allow: Object.keys(ROUTES).filter((k) => k.endsWith(` ${path}`)).map((k) => k.split(" ")[0]!) };
}

const PAGE_POLICY =
  "default-src 'none'; style-src 'self'; script-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

function finish(c: Ctx, res: Response): Response {
  const out = new Response(c.req.method === "HEAD" ? null : res.body, res);
  for (const [name, value] of c.headers) if (name === "set-cookie") out.headers.append(name, value); else out.headers.set(name, value);
  // /authorize says something else, for apps that open it in a small window.
  if (!c.headers.has("cross-origin-opener-policy")) out.headers.set("cross-origin-opener-policy", "same-origin");
  const html = out.headers.get("content-type")?.startsWith("text/html");
  out.headers.set("content-security-policy", html ? PAGE_POLICY : "default-src 'none'; frame-ancestors 'none'");
  out.headers.set("x-content-type-options", "nosniff");
  out.headers.set("referrer-policy", "same-origin");
  out.headers.set("strict-transport-security", "max-age=31536000");
  out.headers.set("x-request-id", c.id);
  return out;
}

export default {
  async fetch(req: Request, env: Env, exec: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    const c: Ctx = { req, url, env, exec, headers: new Headers(), id: `req_${randomText(16)}` };
    const path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, "") || "/" : "/";
    const hit = find(req.method, path);
    const api = "route" in hit ? hit.route.api : path.startsWith("/v1") || path.startsWith("/hooks") || path === "/mcp";
    try {
      if (!("route" in hit)) {
        if (hit.allow.length) throw new ApiError(405, "wrong_method", `Use ${hit.allow.join(" or ")} here.`, {}, { allow: hit.allow.join(", ") });
        throw new ApiError(404, "not_found", "There is nothing at this address.");
      }
      if (env.API_ON === "off" && !hit.route.always) throw closed();
      return finish(c, await hit.route.run(c, hit.id));
    } catch (e) {
      const known = e instanceof ApiError ? e : new ApiError(500, "our_mistake", "Something broke on our side. Nothing was charged. Please try again.", { request_id: c.id });
      // Only the kind of trouble and the request's number: no address, no key, no name.
      if (!(e instanceof ApiError)) console.error(`${c.id} ${req.method} ${"route" in hit ? path : "?"}: ${e instanceof Error ? e.message : "unknown"}`);
      for (const [name, value] of Object.entries(known.headers)) c.headers.set(name, value);
      return finish(c, api ? json(known.status, errorBody(url.origin, known)) : pages.problem(c, known));
    }
  },

  async scheduled(event: ScheduledController, env: Env): Promise<void> {
    await runCron(env, event.cron);
  },
} satisfies ExportedHandler<Env>;
