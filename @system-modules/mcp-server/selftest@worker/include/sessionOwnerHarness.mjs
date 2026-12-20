// @DOC Isolated HTTP harness for the real MCP route: authentication and Fastify are doubles; the SDK transport is real.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { AsyncLocalStorage } from "node:async_hooks";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ListToolsRequestSchema, LATEST_PROTOCOL_VERSION } from "@modelcontextprotocol/sdk/types.js";
import register from "../../hooks@mcp/route.mcp.mjs";
import initialize from "../../module@mcp.mjs";

export async function runSessionOwnerHarness() {
    const context = new AsyncLocalStorage();
    const routes = new Map();
    const servers = [];
    let resolutions = 0;
    let inactive = false;
    let lookup;
    let verify;
    let credentialVersion = 1;
    let observedOrigin;
    const sessions = {
        alice: { user_id: "alice", oauth_client_id: "client-a", permissions: ["basic"] },
        bob: { user_id: "bob", oauth_client_id: "client-a", permissions: ["basic"] },
        client: { user_id: "alice", oauth_client_id: "client-b", permissions: ["basic"] },
        local: { user_id: "alice", permissions: ["basic"] },
    };
    globalThis.ß = {
        modules: () => [],
        module: {},
        thread: { port: () => 0 },
        context: { get: () => context.getStore(), isSystem: () => context.getStore()?.system === true },
    };
    // The module context double: module@mcp.mjs declares its dependencies with this.impose, so the
    // double provides one that only passes its argument through. Its one hard ingress (the database
    // module's audit writer) answers "not recorded". The route gets the same writer through the module return
    // (register's `this` below); no call in this harness reaches supervision or a rate-limit refusal.
    const ingress = () => ({ run: { recordToolAudit: async () => false } });
    const capabilities = await initialize.call({ bootstep: () => ({ register() {} }), impose: (resource) => resource, ingress });
    assert.equal(await capabilities.revalidateSessionOrigin("missing"), null);
    globalThis.ß = {
        DEFAULT_LANG: "en",
        context: { run: (actor, fn) => context.run(actor, fn), get: () => context.getStore(), isSystem: () => context.getStore()?.system === true },
        mcpServer: {
            validateRequest: async (request) => {
                const session = sessions[request.headers["x-test-identity"]];
                return { valid: true, session, credential: { key: "test:" + credentialVersion, revalidate: async () => session } };
            },
            resolvePrincipal: async (user_id) => { resolutions++; return inactive ? {} : { user_id }; },
            create() {
                const server = new McpServer({ name: "session-owner-test", version: "1" });
                server.server.registerCapabilities({ tools: {} });
                server.server.setRequestHandler(ListToolsRequestSchema, async () => {
                    assert.equal(context.getStore()?.user_id, "alice");
                    const origin = context.getStore()?.mcpOrigin;
                    assert.equal(typeof origin, "string");
                    if (observedOrigin) assert.equal(origin, observedOrigin);
                    observedOrigin = origin;
                    assert.equal(lookup(origin, "alice"), true);
                    assert.equal(lookup(origin, "bob"), false);
                    assert.deepEqual(await verify(origin, "alice"), { actor: "alice", categories: ["basic"] });
                    assert.equal(await verify(origin, "bob"), null);
                    assert.deepEqual(await capabilities.revalidateSessionOrigin(origin), { actor: "alice", categories: ["basic"] });
                    assert.equal(await context.run({ user_id: "alice", system: true }, () => capabilities.revalidateSessionOrigin(origin)), null);
                    assert.equal(await context.run({ user_id: "bob" }, () => capabilities.revalidateSessionOrigin(origin)), null);
                    assert.equal(await context.run({}, () => capabilities.revalidateSessionOrigin(origin)), null);
                    return { tools: [] };
                });
                servers.push(server);
                return server;
            },
        },
    };
    const fastify = Object.fromEntries(["get", "post", "delete"].map((method) => [method, (path, options) => routes.set(method.toUpperCase() + " " + path, options)]));
    await register.call({
        registerSessionOriginLookup(fn) { lookup = fn; return capabilities.registerSessionOriginLookup(fn); },
        registerSessionOriginVerifier(fn) { verify = fn; return capabilities.registerSessionOriginVerifier(fn); },
        recordToolAudit: capabilities.recordToolAudit,
        msg() {}, notice() {}, err() { assert.fail("route registration failed"); },
    }, { fastify });
    assert.equal(capabilities.registerSessionOriginVerifier(() => true), false, "provider is installed only once");
    const http = createServer(async (raw, response) => {
        const handler = routes.get(raw.method + " " + raw.url);
        const request = { raw, headers: raw.headers };
        const reply = {
            raw: response,
            code(status) { response.statusCode = status; return this; },
            send(body) { response.setHeader("content-type", "application/json"); response.end(body === undefined ? undefined : JSON.stringify(body)); return this; },
            hijack() {},
        };
        try {
            const parts = [];
            for await (const chunk of raw) parts.push(chunk);
            if (parts.length) request.body = JSON.parse(Buffer.concat(parts).toString());
            await handler.preHandler(request, reply);
            if (!response.writableEnded) await handler.handler(request, reply);
        } catch { response.statusCode = 500; response.end(); }
    });
    await new Promise((resolve) => http.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${http.address().port}/mcp`;
    async function request(method, identity, sid, body) {
        return await fetch(url, { method, headers: {
            "x-test-identity": identity, accept: "application/json, text/event-stream", "content-type": "application/json",
            ...(sid ? { "mcp-session-id": sid, "mcp-protocol-version": LATEST_PROTOCOL_VERSION } : {}),
        }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(5000) });
    }
    try {
        const initialized = await request("POST", "alice", null, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: "test", version: "1" } } });
        assert.equal(initialized.status, 200);
        const sid = initialized.headers.get("mcp-session-id");
        assert.ok(sid);
        await initialized.json();
        const notification = await request("POST", "alice", sid, { jsonrpc: "2.0", method: "notifications/initialized" });
        assert.equal(notification.status, 202);
        for (const identity of ["bob", "client", "local"]) {
            const post = await request("POST", identity, sid, { jsonrpc: "2.0", id: 2, method: "tools/list" });
            assert.equal(post.status, 404, identity + " cannot dispatch into another session");
            await post.json();
            const get = await request("GET", identity, sid);
            assert.equal(get.status, 400, identity + " cannot open another session's event stream");
            await get.json();
            const deleted = await request("DELETE", identity, sid);
            assert.equal(deleted.status, 200, "foreign deletion has the same inert response as an unknown session");
            const own = await request("POST", "alice", sid, { jsonrpc: "2.0", id: 3, method: "tools/list" });
            assert.equal(own.status, 200, "foreign deletion must not consume the owner's session");
            assert.deepEqual((await own.json()).result.tools, []);
        }
        assert.notEqual(observedOrigin, sid, "the origin is not the public session ID");
        const previousOrigin = observedOrigin;
        observedOrigin = null;
        credentialVersion++;
        const renewed = await request("POST", "alice", sid, { jsonrpc: "2.0", id: 7, method: "tools/list" });
        assert.equal(renewed.status, 200);
        await renewed.json();
        assert.notEqual(observedOrigin, previousOrigin);
        assert.equal(await verify(previousOrigin, "alice"), null, "renewal revokes earlier approval origins");
        inactive = true;
        const revoked = await request("POST", "alice", sid, { jsonrpc: "2.0", id: 4, method: "tools/list" });
        assert.equal(revoked.status, 401);
        await revoked.json();
        inactive = false;
        assert.ok(resolutions >= 14, "each request still refreshes principal authority");
        const deleted = await request("DELETE", "alice", sid);
        assert.equal(deleted.status, 200);
        assert.equal(lookup(observedOrigin, "alice"), false, "termination revokes the origin");
        const replay = await request("POST", "alice", sid, { jsonrpc: "2.0", id: 4, method: "tools/list" });
        assert.equal(replay.status, 404, "termination removes ownership and dispatch together");
        await replay.json();
        const again = await request("POST", "alice", null, { jsonrpc: "2.0", id: 5, method: "initialize", params: { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: "test", version: "1" } } });
        const idleSid = again.headers.get("mcp-session-id");
        await again.json();
        const originalNow = Date.now;
        try {
            Date.now = () => originalNow() + 31 * 60 * 1000;
            const expired = await request("POST", "alice", idleSid, { jsonrpc: "2.0", id: 6, method: "tools/list" });
            assert.equal(expired.status, 404, "a late request cannot revive an idle session before the reaper tick");
            await expired.json();
        } finally { Date.now = originalNow; }
    } finally {
        for (const server of servers) await server.close();
        http.closeAllConnections();
        await new Promise((resolve) => http.close(resolve));
    }
}
