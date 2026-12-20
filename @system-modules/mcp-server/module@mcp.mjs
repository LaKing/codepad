// @DOC MCP server initialization for the MCP thread
/* @DOC
## MCP Server Module

Initializes the MCP server on the dedicated MCP thread.

### Boot Sequence
- Step 4900: expose the per-session MCP server factory and log the tool count
- Step 5000+: Streamable HTTP transport connected via fastify route hook

### One server per session
`await ß.mcpServer.create()` builds a **fresh** `McpServer` with the tool, prompt and
resource handlers registered, and composes its `initialize` instructions under the
caller's refreshed actor. The HTTP transport calls it once per session, inside the
request's actor context, and connects that
server to that session's transport. A single shared server MUST NOT be
connected to multiple transports: the SDK's `Protocol` keeps a single
`_transport` reference, so a shared server would route every reply to the
most-recently-connected transport, bleeding one client's response into
another's stream. Building per session keeps each server's `_transport` bound
to exactly one client.

### Tool Registration
Tools are served from the ß.aid namespace (populated by the aid loader).
We use the low-level Server API for tool handlers because the high-level
McpServer.tool() requires Zod schemas, while our tools export raw JSON Schema.
Auth scoping is per-request: handlers read `extra.authInfo` (threaded from
`req.auth` by the transport), so the same factory serves local and OAuth
sessions with the correct tool filtering for each.

### Supervision of writes
For the bound LOCAL principal — an operator's agent harness on this host —
`invokeAidTool` always runs the assistant's risk gate and mints the confirmed
record from its verdict before the aid is constructed
(`include/operatorSupervision.mjs`, owner decision 2026-09-30). No setting
selects this. An OAuth session gets the remote policy instead
(`include/remoteSupervision.mjs`): safe and classified structural calls run under
the user's own fresh grants with a `delegated` record, destructive and
unclassified calls are refused before the aid is built, and every write is
recorded in `system.audit_log` first. Any other session carries no `risk` record,
so the write aids refuse every mutation (`no-supervision-boundary`).

### Audit of every tool call
Every `tools/call`, local or OAuth, writes one row to `system.audit_log` when it settles
(`include/callAudit.mjs`): user, OAuth client or `local`, tool, operation, risk class,
target, outcome `ok` / `refused` / `error`, reason and duration. See module.md.
*/

import path from "node:path";
import { FILE as LOCAL_TOKEN_FILE } from "./config@mcp/localToken.mjs";
import { validateLocalRequest, localCredential, principalOutcome } from "./include/localAuth.mjs";
import { bindTokenFile } from "./include/localTokenFile.mjs";
import { OPERATOR_TERMINAL_NOTE } from "./include/operatorSupervision.mjs";
import { createSupervision } from "./include/supervision.mjs";
import { REMOTE_OAUTH_NOTE } from "./include/remoteSupervision.mjs";
import { createMcpServer } from "./include/toolServer.mjs";
import { createSurfaces } from "./include/surfaces.mjs";

export default async function () {
    const serverName = ß.NAME || "boilerplate";
    const serverVersion = ß.BUILD_VERSION || "1.0.0";

    // Zero-argument by contract: it refreshes the grants of whoever the /mcp route put in
    // ambient context. Handing it to the factory (rather than letting invokeAidTool derive
    // anything) keeps authority selection entirely at the transport. The permissions module
    // is the PRINCIPAL PROVIDER: without it there is no account to act as, so the local
    // transport is disabled (validator + route refuse) rather than running tools in a
    // context nobody granted. The fallback below only keeps the factory constructible.
    const hasPrincipalProvider = ß.modules().includes("permissions");
    const refreshAmbientActor = hasPrincipalProvider ? this.impose(this.ingress(ß.module.permissions).run.refreshAmbientActor) : (fn) => fn();

    // The aid instruction contract has ONE implementation
    // (@ai-modules/assistant include/instructionAssembly.mjs) so the caps and
    // the drop rules cannot drift between the assistant path and this one. The
    // CONTEXT is captured; its members are read per call, because a consuming
    // module may initialise before the publisher does. Optional: without the
    // assistant module the instruction assembly is skipped (?.-guarded below).
    const AssistantPolicy = ß.modules().includes("assistant") ? this.ingress(ß.module.assistant) : null;

    // ─── SUPERVISION (include/supervision.mjs) ──
    //
    // The MCP boundary's `$function.risk` minting sites, and the only ones on a transport with no chat. Operator-terminal
    // is ALWAYS ON for the bound local principal (owner decision 2026-09-30: no setting, every deployment); remote OAuth
    // mints `delegated` records and writes the audit ledger through the database module. Both decide from server state
    // only — the loaded token binding and the admitted session's identity — so no caller argument selects either.
    // The database module contributes its tool-audit writer via the `mcpAudit` hook on the mcp thread; without it, remote
    // non-safe writes still fail closed (include/supervision.mjs refuses when the audit writer returns false), while
    // applications without a database module (such as codepad) can still boot the mcp thread cleanly.
    // @hook-optional(mcpAudit) database registers its tool-audit writer; applications without database have no audit ledger
    const recordAudit = async (row) => {
        if (typeof ß.hooks.mcpAudit !== "function") return false;
        const result = await ß.hooks.mcpAudit(row);
        return result?.recorded === true;
    };
    const supervision = createSupervision({ ctx: this, AssistantPolicy, binding: () => ß.config?.["mcp-server"]?.localToken, recordAudit });

    // Instructions, prompts and resources (include/surfaces.mjs). Their `permission` declarations are decided by the aid
    // loader's own gate, so the vocabulary has one implementation; the -loaders wave has published it before this runs.
    const permissionGate = this.impose(this.ingress(ß.module.aid).permissionGate);
    const surfaces = createSurfaces({ refreshAmbientActor, permissionGate, report: (message) => this.err(message) });

    // Initialize ß.mcpServer namespace (mcp thread only)
    // Principal resolution for the transport's per-request check: the fresh store
    // the permissions module produces for a user_id (never SYSTEM — the helper
    // preserves an already-SYSTEM caller only, and this always enters a plain
    // identity context first). Absent without a principal provider.
    const resolvePrincipal = hasPrincipalProvider
        ? (user_id) => ß.context.run({ user_id: user_id ?? null, permissions: {}, groups: [] }, () => refreshAmbientActor(() => ß.context.get()))
        : null;

    ß.mcpServer = {
        resolvePrincipal,
        // Per-session server factory (async: it composes the instructions). The transport hook calls this
        // once per session; there is deliberately no single shared server instance.
        create: () => createMcpServer(refreshAmbientActor, AssistantPolicy, supervision, surfaces, recordAudit),
        serverName: `${serverName}-mcp`,
        serverVersion,

        // The port this thread actually listens on. FIXED by the
        // fixed-vs-dynamic rule (@boilerplate/core/instance.mjs): the `mcp`
        // thread declares `tls: false`, a plaintext listener that local
        // clients — .mcp.json, an editor's MCP config — address directly and
        // must know a priori. Remote OAuth clients use https://mcp.<domain>,
        // which the proxy forwards here over http://localhost:<port>.
        // A second instance declares its own with PORT_MCP.
        port: ß.thread.port(),

        // Default request validator: loopback + local token (secrets/mcp-local-token.json).
        // Rejects all proxied requests (they need OAuth via mcp-remote).
        //
        // Credential evidence stays outside session/authInfo. Only the route's
        // private origin registry retains it; callers cannot submit it as authority.
        validateRequest: async (request) => {
            // Admission is the pure decision in include/localAuth.mjs: loopback AND the
            // provisioned application-administrator token, never loopback alone.
            const readConfig = () => ({
                binding: ß.config?.["mcp-server"]?.localToken,
                localAccess: ß.config?.["mcp-server"]?.localAccess || {},
                principalProvider: hasPrincipalProvider,
            });
            const config = readConfig();
            const result = validateLocalRequest(request, config);
            if (result.valid) result.credential = localCredential(config.binding, readConfig);
            return result;
        },
    };

    // Confirm the factory builds and report the tool count at boot step 4900.
    this.bootstep(4900).register(async () => {
        const toolCount = ß.ModuleManager.listSurface("aid").length;
        this.log("MCP server factory ready:", ß.mcpServer.serverName, "v" + ß.mcpServer.serverVersion, "-", toolCount, "tools (one server per session)");
    });

    let originLookup = null;
    let originVerifier = null;
    return {
        // For @system-modules/mcp-principal, which owns the database side of the local principal (the
        // mcp-principal command and its selftests): the token file this module declares, its one-time
        // binding, the outcome rule and the two write boundaries' sentences. It may not import our include/.
        localTokenPath: () => path.join(ß.SECRETS, LOCAL_TOKEN_FILE),
        bindTokenFile,
        principalOutcome,
        operatorTerminalNote: OPERATOR_TERMINAL_NOTE,
        remoteOAuthNote: REMOTE_OAUTH_NOTE,
        // The one audit writer, for the route's rate-limit row (hooks@mcp/route.mcp.mjs) beside every tools/call row.
        recordToolAudit: recordAudit,
        // Route-owned lifetime evidence only, never approval or credential validity.
        registerSessionOriginLookup(lookup) {
            if (originLookup || typeof lookup !== "function") return false;
            originLookup = lookup;
            return true;
        },
        registerSessionOriginVerifier(verifier) {
            if (originVerifier || typeof verifier !== "function") return false;
            originVerifier = verifier;
            return true;
        },
        async revalidateSessionOrigin(origin) {
            if (ß.context.isSystem()) return null;
            const actor = ß.context.get()?.user_id;
            if (typeof origin !== "string" || typeof actor !== "string" || !originVerifier) return null;
            return await originVerifier(origin, actor);
        },
        sessionOriginExists(origin) {
            if (ß.context.isSystem()) return false;
            const actor = ß.context.get()?.user_id;
            return typeof origin === "string" && typeof actor === "string" && originLookup?.(origin, actor) === true;
        },
    };
}
