// @DOC MCP server instructions, prompts/* and resources/* contributed by modules through the mcpInstructions, mcpPrompts and mcpResources hooks, each served under the caller's refreshed actor.
// Private to mcp-server: module@mcp.mjs builds one `createSurfaces(…)` at module init; include/toolServer.mjs composes the
// instructions and registers the handlers on every per-session server. The hook contracts are in module.md, "Server
// instructions, prompts and resources".
//
// Decision: ONE authorization for listing and direct access, as for tools. An entry is served only when the session's
// category ceiling (include/scope.mjs) admits its `category` (default "basic") AND its `permission` admits the freshly
// resolved actor. `permission` is the aid vocabulary, decided by the aid loader's own `permissionGate`, so the word means
// the same on every MCP surface. Direct access re-reads the contributions and decides afresh: it never trusts a listing.
// Decision: an unknown and an unauthorized name get the same refusal, so get/read reveal nothing that the listing hides
// (a resource URI can carry a document id).
// Mechanism: `asActor` is the tools/call boundary (toolServer.mjs invokeAidTool): `refreshAmbientActor` re-reads the
// grants of whoever the /mcp route put in ambient context, then `ß.context.invocation.prepare()` takes the relation entry
// snapshot. It runs BEFORE the hook, because a contribution may read data to build its listing. Contributors read the actor
// from `ß.context.get()`; the session (`extra.authInfo`) is never handed to them.

import { hasScope } from "./scope.mjs";
import {
    McpError,
    ErrorCode,
    ListPromptsRequestSchema,
    GetPromptRequestSchema,
    ListResourcesRequestSchema,
    ListResourceTemplatesRequestSchema,
    ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { UriTemplate } from "@modelcontextprotocol/sdk/shared/uriTemplate.js";

export const DEFAULT_INSTRUCTIONS =
    "This server gives access to the tools of this application. Each tool description states the rules for that tool. You see only the tools, prompts and resources that your account permits.";

// The MCP specification's error code for a resource that does not exist.
const RESOURCE_NOT_FOUND = -32002;

function isContainer(o) {
    return Object.prototype.toString.call(o) === "[object Object]";
}

// The merged `mcpInstructions` result: its non-empty strings in hook order, or the default. Anything else is ignored.
export function composeInstructions(contributions) {
    if (!isContainer(contributions)) return DEFAULT_INSTRUCTIONS;
    const texts = Object.values(contributions)
        .filter((text) => typeof text === "string" && text.trim() !== "")
        .map((text) => text.trim());
    return texts.length > 0 ? texts.join("\n\n") : DEFAULT_INSTRUCTIONS;
}

function promptArguments(def) {
    return Array.isArray(def.arguments) ? def.arguments.filter((a) => isContainer(a) && typeof a.name === "string" && a.name !== "") : [];
}

function templateMatch(uriTemplate, uri) {
    try {
        return new UriTemplate(uriTemplate).match(uri);
    } catch {
        return null;
    }
}

export function createSurfaces({ refreshAmbientActor, permissionGate, report }) {
    const reported = new Set();
    function reportOnce(message) {
        if (reported.has(message)) return;
        reported.add(message);
        report(message);
    }

    // A refused request is a protocol reply. Throw it at the SDK boundary, after the actor runner has returned.
    // Exceptions from a hook or a malformed result still cross the runner and are reported as application faults.
    const asActor = async (fn) => {
        const reply = await refreshAmbientActor(async () => {
            await ß.context.invocation.prepare();
            return await fn();
        });
        if (reply instanceof McpError) throw reply;
        return reply;
    };

    // @hook-optional(mcpInstructions, mcpPrompts, mcpResources) application extension points; without a contributor the server serves the default instructions and empty lists.
    async function contributions(hook) {
        const merged = typeof hook === "function" ? await hook() : null;
        return isContainer(merged) ? Object.entries(merged) : [];
    }

    function authorized(label, def, session) {
        if (typeof permissionGate !== "function") return false;
        const gate = permissionGate(def.permission);
        if (gate.error) reportOnce("MCP " + label + ": invalid permission (" + gate.error + ") — administrators only");
        return hasScope({ category: typeof def.category === "string" && def.category !== "" ? def.category : "basic" }, session) && gate.permits(ß.context.get()) === true;
    }

    async function prompts(session) {
        const served = [];
        for (const [name, def] of await contributions(ß.hooks.mcpPrompts)) {
            if (!isContainer(def) || typeof def.get !== "function") {
                reportOnce("MCP prompt " + name + " skipped: an entry needs a get(args) function");
                continue;
            }
            if (authorized("prompt " + name, def, session)) served.push({ name, def });
        }
        return served;
    }

    async function resources(session) {
        const served = [];
        for (const [name, def] of await contributions(ß.hooks.mcpResources)) {
            const valid =
                isContainer(def) &&
                typeof def.read === "function" &&
                (typeof def.uri === "string" && def.uri !== "") !== (typeof def.uriTemplate === "string" && def.uriTemplate !== "");
            if (!valid) {
                reportOnce("MCP resource " + name + " skipped: an entry needs a read() function and exactly one of uri, uriTemplate");
                continue;
            }
            if (authorized("resource " + name, def, session)) served.push({ name, def });
        }
        return served;
    }

    async function getPrompt({ name, arguments: args = {} }, session) {
        const entry = (await prompts(session)).find((e) => e.name === name);
        if (!entry) return new McpError(ErrorCode.InvalidParams, "Unknown prompt: " + name);
        for (const argument of promptArguments(entry.def)) {
            const value = args?.[argument.name];
            if (argument.required === true && (value === undefined || value === null || value === "")) {
                return new McpError(ErrorCode.InvalidParams, "Prompt " + name + " needs the argument " + argument.name);
            }
        }
        const result = await entry.def.get(args ?? {});
        if (typeof result === "string") return { description: entry.def.description, messages: [{ role: "user", content: { type: "text", text: result } }] };
        if (isContainer(result) && Array.isArray(result.messages)) return result;
        throw new McpError(ErrorCode.InternalError, "Prompt " + name + " returned no messages");
    }

    async function readResource({ uri }, session) {
        const served = await resources(session);
        let entry = served.find((e) => e.def.uri === uri);
        let variables = {};
        for (const candidate of entry ? [] : served) {
            const match = candidate.def.uriTemplate ? templateMatch(candidate.def.uriTemplate, uri) : null;
            if (match) {
                entry = candidate;
                variables = match;
                break;
            }
        }
        if (!entry) return new McpError(RESOURCE_NOT_FOUND, "Resource not found: " + uri);
        const result = await entry.def.read({ uri, variables });
        if (typeof result === "string") return { contents: [{ uri, mimeType: entry.def.mimeType || "text/plain", text: result }] };
        if (isContainer(result) && Array.isArray(result.contents)) return { contents: result.contents.map((content) => ({ uri, ...content })) };
        throw new McpError(ErrorCode.InternalError, "Resource " + entry.name + " returned no contents");
    }

    const describe = ({ name, def }, key) => ({ [key]: def[key], name, title: def.title, description: def.description, mimeType: def.mimeType });

    return {
        // Called once per session by createMcpServer, inside the route's actor context.
        instructions: () => asActor(async () => composeInstructions(await ß.hooks.mcpInstructions?.())),

        // Before connect: the SDK refuses a capability change on a connected server.
        register(lowServer) {
            lowServer.registerCapabilities({ prompts: {}, resources: {} });
            lowServer.setRequestHandler(ListPromptsRequestSchema, (request, extra) =>
                asActor(async () => ({
                    prompts: (await prompts(extra.authInfo)).map(({ name, def }) => ({ name, title: def.title, description: def.description, arguments: promptArguments(def) })),
                })),
            );
            lowServer.setRequestHandler(GetPromptRequestSchema, (request, extra) => asActor(() => getPrompt(request.params, extra.authInfo)));
            lowServer.setRequestHandler(ListResourcesRequestSchema, (request, extra) =>
                asActor(async () => ({ resources: (await resources(extra.authInfo)).filter((e) => e.def.uri).map((e) => describe(e, "uri")) })),
            );
            lowServer.setRequestHandler(ListResourceTemplatesRequestSchema, (request, extra) =>
                asActor(async () => ({ resourceTemplates: (await resources(extra.authInfo)).filter((e) => e.def.uriTemplate).map((e) => describe(e, "uriTemplate")) })),
            );
            lowServer.setRequestHandler(ReadResourceRequestSchema, (request, extra) => asActor(() => readResource(request.params, extra.authInfo)));
        },
    };
}
