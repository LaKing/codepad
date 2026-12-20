// @DOC Operator-terminal supervision for the local MCP transport — the pure decision "is this admitted call the operator's own agent harness on this host", and the server-minted risk record that decision produces. Always on for the bound local principal; there is no setting.
/* @DOC
## The ruling, and the principal it does not bind

`admin-assistant-background-editing` (owner ruling `006.clarified` §1) put the
supervision check where a write EXECUTES: `database-write` and
`collection-definition` run a mutation only from a call carrying a server-minted
`$function.risk` with an accepted `decision` — `confirmed`, the one this boundary
mints for a write (`autonomous` belongs to a personality and there is none here) —
plus the generation it was established on. The MCP dispatcher minted nothing, so the local transport was
read-only for direct callers.

Owner decision 2026-09-30: the bound local principal IS the operator — an agent
harness (Claude Code, Codex) started on the deployment host as the runtime user,
holding the application-administrator token. It reads and WRITES data through
the framework machinery on every application, instance and deployment, with no
configuration and no in-chat confirmation. So the MCP boundary mints the
confirmed record for that principal unconditionally — from server state only,
exactly as the two socket boundaries do — and the aids' own gates run unchanged.

## What is decided here, and what is not

`operatorTerminalApplies` answers from the loaded TOKEN BINDING and the admitted
session's identity, never from anything the caller carries: the session must
name the bound local account and carry no OAuth client id. An OAuth session is
never covered — it is a remote user who consented to scopes, not the operator's
terminal — and gets the remote policy instead (`remoteSupervision.mjs`).

`operatorRiskRecord` builds the record the aid gate reads. Its shape is the
socket boundaries' `riskRecord` with two honest differences: `mode` is
`"operator-terminal"` (there is no personality and no operating mode) and
`transport` is `"mcp"` (there is no chat). `decision` is `"confirmed"` for a
non-`safe` class and `"execute"` for `safe`, so a stored exchange or a log line
reading the record tells an operator-terminal write apart from an in-chat
confirmation.

What is NOT decided here: the classification (the assistant's one classifier),
the target state (the database module's strict resolvers, reached through the
assistant's `resolveToolCall`), the write-target gate, permissions, the `_rev`
binding and the execution-side reservation (all inside the aid). This file adds
a minting site; it removes no check.
*/

export const OPERATOR_TERMINAL = "operator-terminal";

// The one sentence the tools/list description of a data-write tool gains for
// the operator's session, so the agent reads the boundary's own contract next
// to the aid's generic block (which describes the in-chat confirmation).
export const OPERATOR_TERMINAL_NOTE = "This session is the operator's own terminal: writes run directly, with no in-chat confirmation step. The server composes the field-level diff itself, binds the write to the document generation it read, refuses a target it cannot resolve (gone, revisionless, open in an editor, seed-mirroring, diff over the cap), and returns the change it made under `change`.";

function isContainer(o) {
    return Object.prototype.toString.call(o) === "[object Object]";
}

// `binding` is the loaded secrets/mcp-local-token.json ({token, user_id}),
// `session` the admitted request's session (the route's `request.mcpSession`,
// reached in the SDK handlers as `extra.authInfo`).
export function operatorTerminalApplies({ binding, session } = {}) {
    if (!isContainer(session)) return false;
    if (session.oauth_client_id !== undefined && session.oauth_client_id !== null) return false;
    const bound = binding?.user_id;
    if (typeof bound !== "string" || bound.trim() === "") return false;
    return typeof session.user_id === "string" && session.user_id === bound;
}

// The record the aid gate reads. `targetDigest` is the assistant's
// `targetStateDigest(gate.targetState)` — "-" where no state was resolved, which
// the gate refuses as `diff-not-composable` for a row-bound write, exactly as it
// does for the socket boundaries.
export function operatorRiskRecord(gate, targetDigest) {
    const riskClass = typeof gate?.class === "string" ? gate.class : "structural";
    return Object.freeze({
        class: riskClass,
        unclassified: gate?.unclassified === true,
        mode: OPERATOR_TERMINAL,
        targetDigest: typeof targetDigest === "string" && targetDigest.length > 0 ? targetDigest : "-",
        transport: "mcp",
        decision: riskClass === "safe" ? "execute" : "confirmed",
    });
}

// A PRE-MINT refusal the gate returned (`decision: "refuse-target"`), in the
// envelope the write aids use for their own refusals — `{success: false,
// outcome, error}` — so an agent handles both with one rule. Nothing ran.
export function operatorTargetRefusal({ module, name, parameters, refusal } = {}) {
    const operation = isContainer(parameters) && typeof parameters.operation === "string" ? parameters.operation : null;
    const target = isContainer(parameters)
        ? [parameters.database, parameters.collection].filter((v) => typeof v === "string" && v.length > 0).join("/") + (typeof parameters.id === "string" && parameters.id.length > 0 ? "#" + parameters.id : "")
        : "";
    const label = String(module) + "." + String(name) + (operation ? " / " + operation : "");
    const outcome = String(refusal?.outcome ?? "refused");
    const cause = String(refusal?.cause ?? "").trim().replace(/\.$/, "");
    return {
        success: false,
        outcome,
        error: label + " refused" + (target ? " on " + target : "") + " — " + cause + ". Nothing was written; the target could not be resolved into a change the server can vouch for. Read it again before deciding what to do.",
    };
}

// The one log line, server-derived facts only.
export function operatorLogLine({ module, name, gate, decision } = {}) {
    return "mcp.risk " + String(module) + "." + String(name) + " class=" + String(gate?.class) + (gate?.unclassified === true ? " UNCLASSIFIED" : "") + " supervision=" + OPERATOR_TERMINAL + " decision=" + String(decision);
}
