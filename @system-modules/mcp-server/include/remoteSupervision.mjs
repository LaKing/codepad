// @DOC Remote OAuth MCP supervision: the pure decisions for a session of a remote OAuth client — whether it applies, which classified calls it lets through, the `delegated` record it mints and the refusal envelope
/* @DOC
## The remote OAuth write policy

A remote OAuth client acts for one signed-in user who consented to scopes. Nobody
on the server can confirm its calls, and it is not the operator's terminal
(`operatorSupervision.mjs`; the two `applies` functions never overlap: that one
requires NO `oauth_client_id`, this one requires one). So the MCP boundary runs
the assistant's own gate (`resolveToolCall`: strict target resolution, open-editor
consult, classification) and decides from the class alone:

| Verdict | Result |
|---|---|
| `refuse-target` | refused, nothing built (the target envelope) |
| `safe` | runs; record `decision: "execute"` |
| classified `structural` | runs under the user's fresh grants; record `decision: "delegated"` |
| `destructive` | refused before the aid is built (`remote-refused`) |
| unclassified | refused before the aid is built (`remote-refused`, fail closed) |

The `autonomousBarred` cell is not read: it bars a personality, and there is none here.
The aids accept `delegated` for named structural operations only
(`database-write` include/writePreparation.mjs, `collection-definition`
include/definitionGates.mjs), so a defect here still cannot run a removal.
*/

export const REMOTE_OAUTH = "oauth-mcp";
export const DELEGATED = "delegated";

// Appended to every data-write tool description of a remote session, outside the aid's capped block.
export const REMOTE_OAUTH_NOTE =
    "This session is a remote client acting for the signed-in user: writes run under that user's own permissions, with no confirmation step. The server binds each write to the document generation it read, refuses removals, unversioned overwrites and every other destructive change, records each write in the audit log, and returns the change it made under `change`.";

// The tools a remote session may still call when the assistant module (the classifier) is not loaded: read-only by
// category, plus the read-only tools of the `system` category. Every other call is refused (fail closed).
export const REMOTE_FALLBACK_CATEGORIES = Object.freeze(["basic", "data-read", "mcp", "ui-read"]);
export const REMOTE_FALLBACK_TOOLS = Object.freeze({
    "documentation.documentation": true,
    "usage.system-metrics": true,
    "system-aid.system-log": true,
    "system-aid.date-and-time": true,
    "document-seeder.database-seed-read": true,
    "datamemory.sensor-data": true,
    "zerotier.zerotier": Object.freeze(["getStatus", "listNetworks", "getNetworkDetails", "listMembers", "listPeers"]),
});

function isContainer(o) {
    return Object.prototype.toString.call(o) === "[object Object]";
}

const nonEmpty = (v) => typeof v === "string" && v.trim() !== "";

export function remoteOAuthApplies({ session } = {}) {
    return isContainer(session) && nonEmpty(session.oauth_client_id) && nonEmpty(session.user_id);
}

export function remoteFallbackAllows({ tool, module, name, parameters } = {}) {
    if (REMOTE_FALLBACK_CATEGORIES.includes(tool?.category)) return true;
    const row = REMOTE_FALLBACK_TOOLS[String(module) + "." + String(name)];
    if (row === true) return true;
    return Array.isArray(row) && isContainer(parameters) && row.includes(parameters.operation);
}

// null when the class lets the call through, otherwise the refusal `{outcome, cause}`.
export function remotePolicyRefusal(gate) {
    if (gate?.class === "safe") return null;
    if (gate?.unclassified === true) return { outcome: "remote-refused", cause: "this call has no risk classification, and a remote session runs classified calls only" };
    if (gate?.class === "structural") return null;
    return { outcome: "remote-refused", cause: "this change is destructive (it can lose data or run code), and a remote session cannot make one" };
}

// The record the aid gates read. `targetDigest` as in operatorRiskRecord: "-" where no state was resolved.
export function remoteRiskRecord(gate, targetDigest, clientId) {
    const riskClass = typeof gate?.class === "string" ? gate.class : "structural";
    return Object.freeze({
        class: riskClass,
        unclassified: gate?.unclassified === true,
        mode: REMOTE_OAUTH,
        targetDigest: nonEmpty(targetDigest) ? targetDigest : "-",
        transport: "mcp",
        decision: riskClass === "safe" ? "execute" : DELEGATED,
        oauthClientId: nonEmpty(clientId) ? clientId : null,
    });
}

// The envelope the write aids use for their own refusals — `{success: false, outcome, error}`. Nothing ran.
export function remoteRefusal({ module, name, parameters, outcome, cause } = {}) {
    const p = isContainer(parameters) ? parameters : {};
    const operation = nonEmpty(p.operation) ? p.operation : null;
    const target = [p.database, p.collection].filter(nonEmpty).join("/") + (nonEmpty(p.id) ? "#" + p.id : "");
    const next =
        operation === "deleteDocument"
            ? "archive the document instead (archiveDocument), or ask the user to delete it in the application."
            : "ask the user to make this change in the application.";
    const label = String(module) + "." + String(name) + (operation ? " / " + operation : "");
    return {
        success: false,
        outcome: String(outcome ?? "remote-refused"),
        error: label + " refused" + (target ? " on " + target : "") + " — " + String(cause ?? "").replace(/\.$/, "") + ". Nothing was attempted; " + next,
    };
}

// The one log line, server-derived facts only.
export function remoteLogLine({ module, name, gate, decision, session } = {}) {
    return (
        "mcp.risk " +
        String(module) +
        "." +
        String(name) +
        " class=" +
        String(gate?.class) +
        (gate?.unclassified === true ? " UNCLASSIFIED" : "") +
        " supervision=" +
        REMOTE_OAUTH +
        " user=" +
        String(session?.user_id) +
        " client=" +
        String(session?.oauth_client_id) +
        " decision=" +
        String(decision)
    );
}
