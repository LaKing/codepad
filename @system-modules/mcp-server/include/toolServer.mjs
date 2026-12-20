// @DOC The per-session MCP server behind ß.mcpServer.create: tools/list and tools/call over the aid surface, with one per-user authorization for both and the boundary's supervision minting, plus the instructions, prompts and resources of include/surfaces.mjs.
// Private to mcp-server: imported by module@mcp.mjs only, which captures the actor refresh, the assistant context, the
// supervision minters (include/supervision.mjs), the surfaces (include/surfaces.mjs) and the database's audit writer once at
// module init and hands them to createMcpServer.

import { TARGETING_PERMISSION } from "./localAuth.mjs";
import { auditedCall } from "./callAudit.mjs";
import { hasScope } from "./scope.mjs";
import { OPERATOR_TERMINAL_NOTE } from "./operatorSupervision.mjs";
import { REMOTE_OAUTH, REMOTE_OAUTH_NOTE } from "./remoteSupervision.mjs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ListToolsRequestSchema, CallToolRequestSchema } from "@modelcontextprotocol/sdk/types.js";

function isContainer(o) {
    return Object.prototype.toString.call(o) === "[object Object]";
}

/**
 * Invoke an aid tool using the $function pattern and return the result.
 *
 * The ACTOR is NOT decided here (only whether that actor may use this tool, by
 * `authorized`, first thing). The `/mcp` route — the only real transport
 * dispatch site — has already entered the ambient context for this request: the
 * identity of the bound local principal or of the OAuth user, never SYSTEM. The
 * tools/call handler below re-resolves that ambient actor's grants at execution time
 * (`refreshAmbientActor`, zero arguments) before it calls this, exactly as runFunctionTool does on
 * the socket transports. There is no marker, no token and no session shape from
 * which SYSTEM can be selected, so nothing exported can mint it.
 *
 * `$function.session` survives as a ROUTING HINT only: a freshly built
 * `{ user_id, seeAll }` view — never the auth object itself — read by
 * ß.run.socketio.resolveTargetClient to scope cross-thread client discovery.
 * There is no browser `sid` on the MCP path.
 *
 * SUPERVISION (include/supervision.mjs). `supervision` is the operator-terminal
 * minter for the bound local principal, the remote minter for an OAuth session,
 * or null for any other session — then the literal below carries no `risk` and no
 * `expect`, and the write aids refuse every mutation (`no-supervision-boundary`). The minter runs INSIDE the
 * actor refresh, because the assistant's gate resolves the target under the
 * caller's own (freshly resolved) grants, exactly where the socket boundaries
 * run it. A pre-mint refusal returns the refusal and constructs no aid.
 *
 * AUDIT (include/callAudit.mjs). `call` is the audit row's accumulator: this function reports the risk class the
 * minter derived and the access-denied refusal, which has no aid answer to read it from.
 */
async function invokeAidTool(tool, moduleName, toolName, args, session, supervision, call) {
    // The call path decides on its own, never from the listing, before anything is prepared or minted.
    if (!authorized(tool, session)) {
        Object.assign(call, { outcome: "refused", reason: "access-denied" });
        return { error: `Access denied for ${moduleName}.${toolName}` };
    }
    // The relation entry snapshot, for the refreshed actor and before the aid runs (the /mcp routes opt out of the HTTP
    // preHandler, whose actor is identity-only): a relation change during the tool call is not observed.
    await ß.context.invocation.prepare();
    const $function = {
        name: toolName,
        module: moduleName,
        parameters: args,
        // Routing hint only. Cross-user targeting is the principal's explicit
        // TARGETING_PERMISSION grant, resolved fresh — never inferred from anything else.
        session: { user_id: session?.user_id ?? null, seeAll: Boolean(ß.context.get()?.permissions?.[TARGETING_PERMISSION]) },
    };
    let minted = null;
    if (supervision) {
        minted = await supervision.mint({ tool, module: moduleName, name: toolName, parameters: args });
        call.risk_class = minted.risk?.class ?? minted.risk_class ?? null;
        if (minted.refusal) return minted.refusal;
        // Assigned UNCONDITIONALLY, as the socket boundaries do — `expect` is
        // null where the state carries no generation — so nothing else can
        // stand in for a precondition.
        $function.risk = minted.risk;
        $function.expect = minted.expect;
    }
    const Aid = await tool($function);
    const result = Aid && Aid.output ? await Aid.output(args) : Aid;
    // The change the server vouched for, returned beside the aid's own answer.
    // It is the PROPOSAL the operator confirmed (or the remote user's grants admitted), so an aid that reports its own
    // `change`, read back from the stored row (`collection-definition`), keeps
    // it: the proposal cannot see what the mold defaulted or stripped on save.
    if (minted?.change && isContainer(result) && result.success === true && !Object.hasOwn(result, "change")) return { ...result, change: minted.change };
    return result;
}

/**
 * Format a tool result into MCP content response format.
 */
function formatMcpResult(result) {
    if (result?.error) {
        return { content: [{ type: "text", text: `Error: ${result.error}` }], isError: true };
    }
    if (typeof result === "string") {
        return { content: [{ type: "text", text: result }] };
    }
    return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
}

// THE authorization of both tools/list and tools/call: the session's category ceiling (token scope or local
// config) AND the aid's own `permission` declaration against the actor's grants. Callers run it inside
// `refreshAmbientActor`, so the ambient store holds grants re-read from the user and group records. A tool
// without `permits` (registered outside the aid loader) is refused.
function authorized(tool, session) {
    return hasScope(tool, session) && typeof tool.permits === "function" && tool.permits(ß.context.get()) === true;
}

/**
 * Build a fresh MCP server with tool, prompt and resource handlers registered. One of these is
 * created PER SESSION and connected to that session's transport (see the
 * "One server per session" note in module@mcp.mjs). Reused for every session, so the
 * handler bodies must hold no per-session state — they read it from `extra`.
 * The `initialize` instructions are the one per-session value: the SDK takes them at construction, so they are
 * composed here, under the actor the route entered before calling `ß.mcpServer.create()`.
 */
export async function createMcpServer(refreshAmbientActor, AssistantPolicy, supervision, surfaces, recordAudit) {
    const mcpServer = new McpServer({ name: ß.mcpServer.serverName, version: ß.mcpServer.serverVersion }, { instructions: await surfaces.instructions() });

    // Access the underlying Server for custom request handlers.
    // McpServer.tool() requires Zod schemas, but our tools use raw JSON Schema.
    // We register tools/list and tools/call handlers directly on the low-level Server.
    const lowServer = mcpServer.server;

    // Declare tool capabilities
    lowServer.registerCapabilities({ tools: { listChanged: true } });
    surfaces.register(lowServer);

    // tools/list — serve tool definitions from ß.aid with raw JSON Schema, filtered by `authorized`
    // under freshly resolved grants (the route's context carries identity only).
    async function listTools(session) {
        const tools = [];
        // Which boundary supervises THIS session's writes, decided once per listing
        // from server state (the token binding + the admitted session's identity), so
        // the boundary's sentence below is appended only where it is true.
        const mode = supervision.modeOf(session);
        const note = mode === REMOTE_OAUTH ? REMOTE_OAUTH_NOTE : mode === null ? null : OPERATOR_TERMINAL_NOTE;
        for (const { module: moduleName, name: toolName, value: tool } of ß.ModuleManager.listSurface("aid")) {
            if (!authorized(tool, session)) continue;

            // An MCP session has no system-prompt channel and no model
            // identity, so an aid's GENERIC instruction block is delivered
            // here — appended to that tool's description, which is the only
            // text MCP carries. Overrides never apply (nothing to key them
            // on); a remote OAuth session reads the aid's `remoteInstruction` where it
            // has one. This is the one intentional divergence in delivery SHAPE;
            // the grant-iff-delivered rule is the same, so an aid whose block
            // cannot be delivered is omitted from the list rather than served
            // with a bare description. Read the member lazily: this module may
            // initialise before @ai-modules/assistant publishes it.
            let description = tool.description || "";
            const assemble = AssistantPolicy?.assembleInstructions;
            if (typeof assemble === "function") {
                const assembly = await assemble({ aids: [{ module: moduleName, name: toolName, id: `${moduleName}.${toolName}`, value: tool }], remote: mode === REMOTE_OAUTH });
                if (assembly.dropped.length > 0) continue;
                const block = assembly.blocks[0]?.body;
                if (block) description = description ? description + "\n\n" + block : block;
            }
            // The BOUNDARY's own sentence, outside the aid's capped generic block:
            // the operator's harness approval, or the remote user's own permissions,
            // stands where the in-chat confirmation would. Data-write tools only.
            if (note !== null && tool.category === "data-write") description = description ? description + "\n\n" + note : note;

            let inputSchema;
            try {
                inputSchema = tool.getInputSchema ? await tool.getInputSchema() : tool.inputSchema || { type: "object", properties: {} };
            } catch {
                continue;
            }
            tools.push({
                name: `${moduleName}.${toolName}`,
                description,
                inputSchema,
            });
        }
        return { tools };
    }
    lowServer.setRequestHandler(ListToolsRequestSchema, async (request, extra) => await refreshAmbientActor(() => listTools(extra.authInfo)));

    // tools/call — invoke aid tools using the $function pattern. One refresh of the ambient actor covers the whole call,
    // so the lookup refusals are audited too, and the audit row (include/callAudit.mjs) carries the fresh grants.
    lowServer.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
        const session = extra.authInfo;
        const { name: fullName, arguments: rawArgs } = request.params;
        const args = rawArgs || {};
        const unknown = (call, text) => {
            Object.assign(call, { outcome: "error", reason: "unknown-tool" });
            return { content: [{ type: "text", text: `Error: ${text}` }], isError: true };
        };
        const audited = { recordAudit, session, mode: supervision.modeOf(session), tool: fullName, parameters: args };
        return await refreshAmbientActor(() =>
            auditedCall(audited, async (call) => {
                const dotIndex = fullName.indexOf(".");
                if (dotIndex === -1) return unknown(call, `Invalid tool name format: ${fullName}`);

                const moduleName = fullName.substring(0, dotIndex);
                const toolName = fullName.substring(dotIndex + 1);

                const moduleTools = ß.ModuleManager.getModuleExports(moduleName, "aid");
                if (!moduleTools) return unknown(call, `Module not found: ${moduleName}`);

                const tool = moduleTools[toolName];
                if (!tool) return unknown(call, `Tool not found: ${fullName}`);

                try {
                    call.answer = await invokeAidTool(tool, moduleName, toolName, args, session, supervision.for(session), call);
                    return formatMcpResult(call.answer);
                } catch (error) {
                    Object.assign(call, { outcome: "error", reason: "exception" });
                    return { content: [{ type: "text", text: `Error: ${error.message}` }], isError: true };
                }
            }),
        );
    });

    return mcpServer;
}
