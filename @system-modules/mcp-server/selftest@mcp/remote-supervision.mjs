// @DOC Pins remote OAuth MCP supervision without a database: who it covers, which verdicts it lets through, the delegated record, the refusal envelope, and the audit-before-mutation order of the minter
/* @DOC
Legs (include/remoteSupervision.mjs, include/supervision.mjs):

1. THE DECISION: an OAuth session (client id + user id) is remote; the operator
   decision never covers it, and a local session is never remote.
2. THE POLICY: `safe` and classified `structural` pass; `destructive` and
   unclassified are refused (`remote-refused`); `autonomousBarred` is not read.
3. THE RECORD: `delegated` for a non-safe class, `execute` for safe, mode
   `oauth-mcp`, the client id, frozen.
4. THE MINTER, against a stub gate and a recording audit writer: a refused call
   never reaches the aid and reports its class (the call's one terminal row is
   include/callAudit.mjs's); a structural call records `attempted`
   BEFORE it is minted; without an audit writer, or when the intent row fails, a
   non-safe call is refused (`audit-unavailable`); without the assistant gate only
   the read-only fallback runs.

The real route (fresh grants, the stored rows, tools/list) is
`@system-modules/mcp-principal/selftest@mcp/remote-oauth-writes@dev.mjs`.
*/
import assert from "node:assert/strict";
import { operatorTerminalApplies, OPERATOR_TERMINAL_NOTE } from "../include/operatorSupervision.mjs";
import { REMOTE_OAUTH, REMOTE_OAUTH_NOTE, remoteOAuthApplies, remotePolicyRefusal, remoteRiskRecord, remoteRefusal, remoteFallbackAllows } from "../include/remoteSupervision.mjs";
import { createSupervision } from "../include/supervision.mjs";

const binding = { token: "a".repeat(64), user_id: "bound-principal" };
const oauth = { user_id: "remote-user", user_name: "Remote", permissions: ["data-write"], oauth_client_id: "client-1" };
const local = { user_id: "bound-principal", permissions: ["data-write"] };
const quiet = { notice() {}, err() {} };

function stubGate(verdict) {
    return { resolveToolCall: async () => verdict, targetStateDigest: () => "diffHash=x|rev=2", targetPrecondition: () => ({ rev: 2 }) };
}

async function mintWith({
    verdict,
    recordAudit,
    tool = { category: "data-write" },
    parameters = { operation: "updateDocument", database: "d", collection: "c", id: "i" },
    module = "database",
    name = "database-write",
}) {
    const supervision = createSupervision({ ctx: quiet, AssistantPolicy: verdict === null ? null : stubGate(verdict), binding: () => binding, recordAudit });
    assert.equal(supervision.modeOf(oauth), REMOTE_OAUTH);
    return await supervision.for(oauth).mint({ tool, module, name, parameters });
}

export default async function remoteSupervision() {
    // ── 1. the decision ──────────────────────────────────────────────────
    assert.equal(remoteOAuthApplies({ session: oauth }), true);
    assert.equal(operatorTerminalApplies({ binding, session: { ...oauth, user_id: binding.user_id } }), false, "an OAuth session is never the operator");
    assert.equal(remoteOAuthApplies({ session: local }), false, "a local session is never remote");
    assert.equal(remoteOAuthApplies({ session: { oauth_client_id: "client-1" } }), false, "no user, no remote session");
    assert.notEqual(REMOTE_OAUTH_NOTE, OPERATOR_TERMINAL_NOTE);
    assert.equal(/confirm(s|ed)? (it )?in the conversation|Supervised:/.test(REMOTE_OAUTH_NOTE), false, "the remote note describes no in-chat confirmation");

    // ── 2. the policy ────────────────────────────────────────────────────
    assert.equal(remotePolicyRefusal({ class: "safe" }), null);
    assert.equal(remotePolicyRefusal({ class: "structural", unclassified: false, autonomousBarred: true }), null, "the autonomy bar binds a personality, not a remote user");
    assert.equal(remotePolicyRefusal({ class: "destructive" })?.outcome, "remote-refused");
    assert.equal(remotePolicyRefusal({ class: "structural", unclassified: true })?.outcome, "remote-refused", "unclassified fails closed");

    // ── 3. the record ────────────────────────────────────────────────────
    const record = remoteRiskRecord({ class: "structural" }, "diffHash=x", "client-1");
    assert.deepEqual(
        { ...record },
        { class: "structural", unclassified: false, mode: REMOTE_OAUTH, targetDigest: "diffHash=x", transport: "mcp", decision: "delegated", oauthClientId: "client-1" },
    );
    assert.equal(Object.isFrozen(record), true);
    assert.equal(remoteRiskRecord({ class: "safe" }, "", "client-1").decision, "execute");
    assert.equal(remoteRiskRecord({ class: "safe" }, "", "client-1").targetDigest, "-");
    const deleteRefusal = remoteRefusal({
        module: "database",
        name: "database-write",
        parameters: { operation: "deleteDocument", database: "d", collection: "c", id: "i" },
        cause: "x",
    });
    assert.equal(deleteRefusal.success, false);
    assert.match(deleteRefusal.error, /archiveDocument/, "a refused delete names the archive");

    // ── 4. the minter ────────────────────────────────────────────────────
    const rows = [];
    const recordAudit = async (row) => rows.push(row) > 0;

    // The terminal row of every call is include/callAudit.mjs's (selftest@mcp/call-audit); the minter reports the class.
    const refused = await mintWith({
        verdict: { class: "destructive", decision: "execute" },
        recordAudit,
        parameters: { operation: "deleteDocument", database: "d", collection: "c", id: "i" },
    });
    assert.equal(refused.refusal?.outcome, "remote-refused");
    assert.equal(refused.risk_class, "destructive", "a refusal reports its class for the call's audit row");
    assert.equal(rows.length, 0, "a refusal writes no row of its own");

    const minted = await mintWith({ verdict: { class: "structural", unclassified: false, decision: "confirm" }, recordAudit });
    assert.equal(minted.risk.decision, "delegated");
    assert.deepEqual(minted.expect, { rev: 2 });
    assert.equal(rows.length, 1, "the intent row is written before the aid runs");
    assert.equal(rows[0].decision, "attempted");
    assert.equal(rows[0].outcome, null);
    assert.equal(rows[0].oauth_client_id, "client-1");
    assert.equal(rows[0].document_id, "i");

    const unbound = await mintWith({ verdict: { class: "structural", unclassified: false }, recordAudit: null });
    assert.equal(unbound.refusal?.outcome, "audit-unavailable", "no audit writer, no remote mutation");
    const failing = await mintWith({ verdict: { class: "structural", unclassified: false }, recordAudit: async () => false });
    assert.equal(failing.refusal?.outcome, "audit-unavailable", "an intent row that is not stored stops the mutation");

    const fallbackWrite = await mintWith({ verdict: null, recordAudit });
    assert.equal(fallbackWrite.refusal?.outcome, "remote-refused", "without the classifier a write is refused");
    const fallbackRead = await mintWith({
        verdict: null,
        recordAudit,
        tool: { category: "system" },
        parameters: { operation: "listNetworks" },
        module: "zerotier",
        name: "zerotier",
    });
    assert.equal(fallbackRead.refusal, undefined);
    assert.equal(remoteFallbackAllows({ tool: { category: "system" }, module: "zerotier", name: "zerotier", parameters: { operation: "deleteNetwork" } }), false);
    assert.equal(remoteFallbackAllows({ tool: { category: "system" }, module: "documentation", name: "documentation", parameters: {} }), true);
}
