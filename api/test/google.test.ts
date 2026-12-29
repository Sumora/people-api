import { describe, expect, it, vi } from "vitest";
import { s256 } from "../src/crypto";
import { HOME, call, count, elsewhere, fakes, join, joinWeb, web } from "./help";

const GOOGLE = { GOOGLE_CLIENT_ID: "id.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "gsecret" };
const begin = (back?: string, headers: Record<string, string> = web) => call("POST", "/signin/google", { body: { back }, headers: { ...elsewhere(), ...headers }, env: GOOGLE });

let sent: URLSearchParams;
/** Google's answer, made to fit the question unless a test says otherwise. */
function google(nonce: string, more: Record<string, unknown> = {}, status = 200) {
  const b64 = (v: unknown) => btoa(JSON.stringify(v)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const who = { iss: "https://accounts.google.com", aud: GOOGLE.GOOGLE_CLIENT_ID, exp: Math.floor(Date.now() / 1000) + 3600, nonce, sub: "1", email: "ann@gmail.com", email_verified: true, ...more };
  fakes.outside.set("https://oauth2.googleapis.com/token", (init) => {
    sent = init!.body as URLSearchParams;
    return Response.json({ id_token: `${b64({ alg: "RS256" })}.${b64(who)}.sig` }, { status });
  });
}
async function through(more: Record<string, unknown> = {}, o: { back?: string; state?: string; code?: string | null; cookie?: string; status?: number; env?: object } = {}) {
  const first = await begin(o.back);
  const q = new URL(first.body.to).searchParams;
  google(q.get("nonce")!, more, o.status);
  const cookie = o.cookie ?? first.headers.get("set-cookie")!.split(";")[0]!;
  const back = new URLSearchParams({ state: o.state ?? q.get("state")!, ...(o.code !== null && { code: o.code ?? "gcode" }) });
  const done = await call("GET", `/signin/google/callback?${back}`, { headers: { cookie, ...elsewhere() }, env: { ...GOOGLE, ...o.env } });
  const session = done.headers.getSetCookie().find((c) => c.startsWith("__Host-s="))?.split(";")[0];
  return { q, done, session };
}

describe("Continue with Google", () => {
  it("is not there until both vars are set", async () => {
    for (const env of [{}, { GOOGLE_CLIENT_ID: "x" }, { GOOGLE_CLIENT_SECRET: "x" }]) {
      expect((await call("GET", "/start", { env })).text).not.toContain("Google");
      expect((await call("GET", "/privacy", { env })).text).not.toContain("Google");
      expect((await call("POST", "/signin/google", { body: {}, headers: web, env })).status).toBe(404);
      expect((await call("GET", "/signin/google/callback?code=x&state=y", { env })).status).toBe(404);
    }
    expect((await call("GET", "/start", { env: GOOGLE })).text).toContain("Continue with Google");
    expect((await call("GET", "/privacy", { env: GOOGLE })).text).toContain("Google learns that you sign in here");
  });

  it("asks with state, nonce and PKCE, and makes an account with the usual credit", async () => {
    const { q, done, session } = await through();
    expect(Object.fromEntries(q)).toMatchObject({ client_id: GOOGLE.GOOGLE_CLIENT_ID, redirect_uri: `${HOME}/signin/google/callback`, response_type: "code", scope: "openid email", code_challenge_method: "S256" });
    expect(await s256(sent.get("code_verifier")!)).toBe(q.get("code_challenge"));
    expect(sent.get("client_secret")).toBe("gsecret");
    expect(done).toMatchObject({ status: 303 });
    expect(done.headers.get("location")).toBe("/app");
    expect(done.headers.get("cross-origin-opener-policy")).toBe("unsafe-none");
    expect(done.headers.getSetCookie().join()).toContain("__Host-g=; ");
    expect((await call("GET", "/v1/account", { headers: { cookie: session! } })).body.credit_left_usd).toBe(1);
    expect(await count("SELECT COUNT(*) AS n FROM credit_given")).toBe(1);
  });

  it("leads to the account that the address has already", async () => {
    const old = await join("a.nn+x@gmail.com");
    const { session } = await through();
    expect(await count("SELECT COUNT(*) AS n FROM accounts")).toBe(1);
    expect((await call("GET", "/v1/keys", { headers: { cookie: session! } })).body.keys[0].last4).toBe(old.key.slice(-4));
  });

  it("does not hand over the account of another spelling at a company", async () => {
    await join("ann+x@corp.example");
    const { done, session } = await through({ email: "ann@corp.example", hd: "corp.example" });
    expect(done.status).toBe(400);
    expect(session).toBeUndefined();
  });

  it("believes Google only about mailboxes that Google runs", async () => {
    for (const more of [{ email_verified: false }, { email_verified: "true" }, { email: "ann@corp.example" }, { email: "ann@corp.example", hd: "corp.example", email_verified: false }, { email: "ann@gmail.com.evil.test" }, { email: undefined }]) {
      const { done, session } = await through(more);
      expect(done.status, JSON.stringify(more)).toBe(400);
      expect(session).toBeUndefined();
      expect(done.text).toContain('href="/start"');
    }
    expect((await through({ email: "Ann@Corp.example", hd: "corp.example" })).session).toBeDefined();
  });

  it("refuses an answer that was not made for this question", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const more of [{ iss: "https://evil.test" }, { aud: "other" }, { exp: 1 }, { nonce: "other" }]) expect((await through(more)).session, JSON.stringify(more)).toBeUndefined();
    expect((await through({}, { status: 400 })).session).toBeUndefined();
    for (const o of [{ state: "other" }, { state: "" }, { cookie: "" }, { cookie: "__Host-g=abc.def" }]) {
      const { done, session } = await through({}, o);
      expect(done.status).toBe(400);
      expect(session).toBeUndefined();
    }
    const other = (await begin()).headers.get("set-cookie")!.split(";")[0]!;
    expect((await through({}, { cookie: other })).session).toBeUndefined();
    expect(await count("SELECT COUNT(*) AS n FROM accounts")).toBe(0);
  });

  it("goes back only to our own pages", async () => {
    const ask = "/authorize?client_id=x&state=a%20b";
    expect((await through({}, { back: ask })).done.headers.get("location")).toBe(ask);
    for (const back of ["https://evil.test/authorize", "//evil.test/authorize", "/\\evil.test", "javascript:alert(1)", "/v1/signout", undefined]) expect((await through({}, { back })).done.headers.get("location"), back).toBe("/app");
    const { done, session } = await through({}, { back: ask, code: null }); // Cancel
    expect([done.headers.get("location"), session]).toEqual([ask, undefined]);
    expect((await begin(`/authorize?state=${"x".repeat(4_000)}`)).status).toBe(400);
  });

  it("starts only from our own page, and follows the rules for new accounts", async () => {
    for (const headers of [{}, { origin: "https://evil.test" }] as Record<string, string>[]) expect((await begin("/app", headers)).status).toBe(403);
    expect((await through({}, { env: { API_ON: "off" } })).done.status).toBe(503);
    expect((await through({}, { env: { NEW_ACCOUNTS_PER_DAY: "0" } })).done.status).toBe(429);
    expect(await count("SELECT COUNT(*) AS n FROM accounts")).toBe(0);
    await joinWeb("ann@gmail.com");
    expect((await through({}, { env: { API_ON: "off" } })).session).toBeDefined();
  });
});
