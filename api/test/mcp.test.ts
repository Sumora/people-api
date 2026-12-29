import { describe, expect, it } from "vitest";
import { HOME, NOBODY, bearer, call, fakes, join } from "./help";

const rpc = (method: string, params?: unknown, headers: Record<string, string> = {}, id: unknown = 1) => call("POST", "/mcp", { body: { jsonrpc: "2.0", id, method, params }, headers });
const tool = (args: unknown, headers: Record<string, string> = {}, name = "find_person") => rpc("tools/call", { name, arguments: args }, headers);

const NEW = "2026-07-28";
const modern = (method: string, params: Record<string, unknown> = {}, headers: Record<string, string> = {}) =>
  rpc(method, { ...params, _meta: { "io.modelcontextprotocol/protocolVersion": NEW, "io.modelcontextprotocol/clientCapabilities": {} } }, { "mcp-protocol-version": NEW, "mcp-method": method, ...(params.name ? { "mcp-name": String(params.name) } : {}), ...headers });

describe("MCP", () => {
  it("shakes hands with a key, and lists its tools also without one", async () => {
    const { key } = await join();
    const hello = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } }, bearer(key));
    expect(hello.body.result).toMatchObject({ protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "sumora-free-api" } });
    expect((await rpc("initialize", { protocolVersion: "1999-01-01" }, { "x-api-key": key })).body.result.protocolVersion).toBe("2025-11-25");
    const note = await call("POST", "/mcp", { body: { jsonrpc: "2.0", method: "notifications/initialized" } });
    expect([note.status, note.text]).toEqual([202, ""]);
    const { tools } = (await rpc("tools/list")).body.result;
    expect(tools.map((t: { name: string }) => t.name)).toEqual(["find_person", "find_company", "find_signals", "find_buyers"]);
    expect(tools[3].description).toContain("Costs half a cent of the user's credit for each company that is named");
    expect(tools[3].inputSchema.properties.days).toMatchObject({ default: 14 });
    expect(tools[1].description).toContain("Costs 1 cent of");
    expect((await call("POST", "/mcp", { body: { jsonrpc: "2.0", id: 1, method: "tools/list" }, env: { PRICE_COMPANY_MICRO: "30000" } })).body.result.tools[1].description).toContain("Costs 3 cents of");
    expect((await rpc("ping")).body.result).toEqual({});
  });

  it("answers with the same key and the same price", async () => {
    const { key } = await join();
    const r = await tool({ website: "acme.com" }, bearer(key));
    expect(r.body.result.structuredContent).toMatchObject({ found: true, name: "Ann Lee", charged_usd: 0.02, credit_left_usd: 0.98 });
    expect(JSON.parse(r.body.result.content[0].text)).toEqual(r.body.result.structuredContent);
    fakes.finder = () => NOBODY;
    expect((await tool({ website: "b.com" }, bearer(key))).body.result.structuredContent.found).toBe(false);
    fakes.reset();
    expect((await tool({ website: "acme.com" }, bearer(key), "find_company")).body.result.structuredContent).toMatchObject({ found: true, facts: { founded: { value: 2016 } }, charged_usd: 0.01 });
    expect((await tool({ website: "acme.com", days: 14 }, bearer(key), "find_signals")).body.result.structuredContent).toMatchObject({ found: true, days: 14, charged_usd: 0.02, credit_left_usd: 0.95 });
    expect((await tool({ website: "acme.com", days: 99 }, bearer(key), "find_signals")).body.result.content[0].text).toContain("bad_request");
  });

  it("answers 401 where an app should open the sign-in page, and always to a dead key", async () => {
    const where = `resource_metadata="${HOME}/.well-known/oauth-protected-resource/mcp", scope="ask"`;
    for (const r of [await rpc("initialize", {}), await modern("server/discover"), await tool({ website: "acme.com" }), await rpc("initialize", {}, {}, "seven")]) {
      expect(r).toMatchObject({ status: 401, body: { jsonrpc: "2.0", error: { message: expect.stringContaining("/start") } } });
      expect(r.headers.get("www-authenticate")).toBe(`Bearer ${where}`);
    }
    expect((await rpc("initialize", {}, {}, "seven")).body.id).toBe("seven");
    for (const headers of [bearer("nope"), bearer(`ppl_live_${"a".repeat(40)}`), bearer(`ppl_at_${"a".repeat(43)}`), { "x-api-key": "nope" }, { authorization: "Bearer" }] as Record<string, string>[]) {
      for (const method of ["initialize", "tools/list", "ping"]) {
        const r = await rpc(method, {}, headers);
        expect(r.status).toBe(401);
        expect(r.headers.get("www-authenticate")).toBe(`Bearer error="invalid_token", error_description="This key or token does not work any more", ${where}`);
      }
    }
    expect(fakes.asked).toHaveLength(0);
  });

  it("tells the model what is wrong", async () => {
    const { key } = await join();
    expect((await tool({}, bearer(key))).body.result.content[0].text).toContain("not_a_website");
    expect((await rpc("tools/call", { name: "other" }, bearer(key))).body.error.code).toBe(-32602);
    expect((await rpc("resources/list")).body.error.code).toBe(-32601);
    expect((await call("POST", "/mcp", { body: "{" })).body.error.code).toBe(-32700);
    expect((await call("POST", "/mcp", { body: [] })).status).toBe(400);
    expect((await call("GET", "/mcp")).status).toBe(405);
    expect((await rpc("tools/list", {}, { origin: "https://evil.test" })).status).toBe(403);
    expect(fakes.asked).toHaveLength(0);
  });

  it("speaks the protocol without a handshake too", async () => {
    const { key } = await join();
    const d = await modern("server/discover", {}, bearer(key));
    expect(d.body.result).toMatchObject({ resultType: "complete", supportedVersions: expect.arrayContaining([NEW]), capabilities: { tools: {} }, cacheScope: "public" });
    expect((await modern("tools/list")).body.result).toMatchObject({ resultType: "complete", ttlMs: expect.any(Number) });
    const r = await modern("tools/call", { name: "find_person", arguments: { website: "acme.com" } }, bearer(key));
    expect(r.body.result).toMatchObject({ resultType: "complete", structuredContent: { name: "Ann Lee" } });
    expect(await modern("nothing/here")).toMatchObject({ status: 404, body: { error: { code: -32601 } } });
    expect(await modern("tools/list", {}, { "mcp-method": "tools/call" })).toMatchObject({ status: 400, body: { error: { code: -32020 } } });
    const old = await rpc("tools/list", { _meta: { "io.modelcontextprotocol/protocolVersion": "1900-01-01" } });
    expect(old).toMatchObject({ status: 400, body: { error: { code: -32022, data: { requested: "1900-01-01" } } } });
  });
});
