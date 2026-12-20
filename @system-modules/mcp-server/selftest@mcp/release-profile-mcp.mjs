// @DOC Pins the MCP grant surface against the v1 release profile: no withheld tool on list or call, a pinned local allowlist, and no tools without a session
//
// Surface 7 of the closed surface table is "the MCP grant path (local and
// OAuth)". Two facts make the LIST an insufficient place to check it:
//
//   * `tools/call` resolves a caller-supplied name through
//     `getModuleExports(module, "aid")[name]`, INDEPENDENTLY of `tools/list` —
//     hiding a tool from the listing denies nothing;
//   * the local transport is the WIDEST caller on the system (trusted-local
//     runs as SYSTEM), so if a withheld capability is reachable anywhere, it is
//     reachable here.
//
// So this file drives the REAL `POST /mcp` route and calls every withheld
// identity BY EXACT NAME, requiring `Tool not found` — the answer the handler
// gives when the registry has no entry, which is the state the release profile
// puts every withheld aid in.
//
// Case 3 is the closed fail-open: `hasScope` used to answer `true` for a
// missing session, making an unauthenticated dispatch the widest caller of all.
// It is proved through the exported factory OFF the route, with no `authInfo`
// attached at all — the only way to present a handler with no session, since
// the route 401s before the SDK is reached.
//
// Remote (OAuth) enablement is pinned by the optional mcp-remote module beside
// the flag it owns (mcp-remote/selftest@mcp/remote-access-live.mjs), so
// mcp-server never imports mcp-remote.
//
// NOT `export const system = true`: this file must observe what the transport
// establishes, not what the runner establishes.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { LOCAL_CLIENT } from "../include/callAudit.mjs";

export const fixtureLifecycle =
    "creates no fixture; each probing tools/call writes one system.audit_log row (client 'local', the bound principal or no actor, a withheld or probe tool, since the start), and the test deletes exactly those rows under SYSTEM";

// The DECLARED local operator allowlist (config/localAccess.mjs). Restated here
// on purpose: reading the config and comparing it to itself would pin nothing.
const LOCAL_PERMISSIONS = ["basic", "data-read", "data-write", "ui-read", "system", "mcp"];

// A shipping tool that needs no arguments — the non-vacuity probe for case 3.
const SHIPPING_TOOL = "system-aid.date-and-time";

function textOf(result) {
    return (result?.content || []).map((c) => c.text || "").join(" ");
}

async function overRoute(port, fn) {
    const client = new Client({ name: "release-profile-selftest", version: "1.0.0" }, { capabilities: {} });
    const transport = new StreamableHTTPClientTransport(new URL("http://127.0.0.1:" + port + "/mcp"), { requestInit: { headers: { Authorization: "Bearer " + (ß.config?.["mcp-server"]?.localToken?.token || "") } } });
    try {
        await client.connect(transport);
        return await fn(client);
    } finally {
        try { await transport.terminateSession(); } catch { /* session already gone */ }
        try { await client.close(); } catch { /* ignore */ }
    }
}

async function offRouteWithoutSession(fn) {
    const server = await ß.mcpServer.create();
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "release-profile-nosession", version: "1.0.0" }, { capabilities: {} });
    try {
        await server.connect(serverTransport);
        await client.connect(clientTransport);
        return await fn(client);
    } finally {
        try { await client.close(); } catch { /* ignore */ }
        try { await server.close(); } catch { /* ignore */ }
    }
}

export default async function releaseProfileMcp() {
    const failures = [];
    const since = new Date();
    const withheld = ß.ModuleManager.withheldAidIdentities();
    if (withheld.length === 0) failures.push("the release profile declares no withheld identity — every assertion below would be vacuous");

    // ── 1. The local allowlist is exactly the declared one ────────────────
    const localAccess = ß.config?.["mcp-server"]?.localAccess || {};
    const permissions = [...(localAccess.permissions || [])].sort();
    if (permissions.join(",") !== [...LOCAL_PERMISSIONS].sort().join(",")) {
        failures.push("the local MCP allowlist is [" + permissions.join(",") + "], expected exactly [" + [...LOCAL_PERMISSIONS].sort().join(",") + "]");
    }
    if (permissions.includes("*")) failures.push("the local MCP allowlist is wildcard-scoped");

    const port = ß.thread(ß.THREAD)?.roles?.servers?.port;
    if (!port) failures.push("the mcp thread exposes no HTTP port — the transport cases cannot run");

    // Audit 461: the listener is loopback-only and loopback is never a credential.
    if (ß.thread("mcp")?.roles?.servers?.host !== "127.0.0.1") failures.push("the mcp thread must declare host 127.0.0.1");
    const bare = await ß.mcpServer.validateRequest({ headers: {}, query: {}, raw: { rawHeaders: [] }, ip: "127.0.0.1", socket: { remoteAddress: "127.0.0.1" } });
    if (bare.valid !== false) failures.push("a loopback request without the local token must be refused");
    // Case 2 presents the instance's own token; without one the route refuses every request, so
    // the case is unavailable on this instance (reported as a skip below), not failed.
    const unprovisioned = !ß.config?.["mcp-server"]?.localToken?.token;
    if (port && localAccess.enabled !== false && !unprovisioned) {
        // ── 2. The real route: list omits, call refuses ────────────────────
        await overRoute(port, async (client) => {
            const listed = (await client.listTools()).tools || [];
            if (listed.length === 0) failures.push("tools/list returned nothing over the real route — the omission assertions would be vacuous");
            if (!listed.some((tool) => tool.name === "interaction-aid.read-screen")) failures.push("ui-read is allowed but read-screen is missing from tools/list");
            for (const id of withheld) {
                if (listed.some((t) => t.name === id)) failures.push("tools/list offers the withheld tool " + id);
            }
            for (const t of listed) {
                if (ß.ModuleManager.aidReleaseDenial(t.name.substring(0, t.name.indexOf(".")), t.name.substring(t.name.indexOf(".") + 1)) !== null) {
                    failures.push("tools/list offers " + t.name + ", which the release profile denies");
                }
            }

            // BY EXACT NAME — the path that does not consult the listing.
            for (const id of withheld) {
                const result = await client.callTool({ name: id, arguments: {} });
                if (result?.isError !== true || !/Tool not found/i.test(textOf(result))) {
                    failures.push("tools/call on the withheld tool " + id + " was not refused as an unknown name: " + JSON.stringify(result).slice(0, 300));
                }
            }
        });
    }

    // ── 3. No session ⇒ no tools ──────────────────────────────────────────
    await offRouteWithoutSession(async (client) => {
        const listed = (await client.listTools()).tools || [];
        if (listed.length !== 0) failures.push("a dispatch with no session listed " + listed.length + " tools — the no-session fail-open is back");
        const result = await client.callTool({ name: SHIPPING_TOOL, arguments: {} });
        if (result?.isError !== true || !/Access denied/i.test(textOf(result))) {
            failures.push("a dispatch with no session was allowed to call " + SHIPPING_TOOL + ": " + JSON.stringify(result).slice(0, 300));
        }
    });

    // Every tools/call above wrote its audit row (include/callAudit.mjs): the bound principal's over the route, an
    // actorless one off it. Remove exactly those.
    this.impose(ß.database);
    const actors = [ß.config?.["mcp-server"]?.localToken?.user_id ?? null, null];
    const Audit = ß.database("system").collection("audit_log");
    const written = { operation: "tool", oauth_client_id: LOCAL_CLIENT, timestamp: { $gte: since }, actor_id: { $in: actors }, tool: { $in: [...withheld, SHIPPING_TOOL] } };
    await ß.context.runAsSystem(() => Audit().deleteMany(written));

    if (failures.length > 0) throw new Error("MCP release profile failed:\n  " + failures.join("\n  "));
    if (port && localAccess.enabled !== false && unprovisioned) return ß.selftest.skip("secrets/mcp-local-token.json is not provisioned on this instance (node @boilerplate/tooling/mcp-token.mjs provision); the real-route case did not run");
}
