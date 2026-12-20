// @DOC Selftest: auditedCall writes exactly one metadata-only row per tools/call — ok, refused (aid answer and access-denied preset), error and throw — with the OAuth client or "local", the session user and the duration.
//
// Pure: a recording writer stands in for database run/recordToolAudit, so no row reaches system.audit_log. The live
// path (toolServer.mjs → recordToolAudit → system.audit_log) is pinned by mcp-principal selftest@mcp/tool-call-audit@dev.
import assert from "node:assert/strict";
import { auditedCall, callOutcome, LOCAL_CLIENT } from "../include/callAudit.mjs";

const SECRET = "selftest-secret-" + Date.now();

function recorder() {
    const rows = [];
    return { rows, recordAudit: async (row) => rows.push(row) > 0 };
}

export default async function () {
    const oauth = { user_id: "selftest-user", oauth_client_id: "client_selftest" };
    const parameters = { operation: "update", database: "tester", collection: "fixtures", id: "doc-1", value: { password: SECRET } };

    // ok: the aid's answer decides, the target comes from the arguments, the client from the session
    let r = recorder();
    const answer = await auditedCall({ recordAudit: r.recordAudit, session: oauth, mode: "oauth-mcp", tool: "m.t", parameters }, async (call) => {
        call.risk_class = "structural";
        call.answer = { success: true, token: SECRET };
        return "formatted";
    });
    assert.equal(answer, "formatted");
    assert.equal(r.rows.length, 1);
    const [ok] = r.rows;
    assert.deepEqual(
        [
            ok.tool,
            ok.tool_operation,
            ok.database,
            ok.collection,
            ok.document_id,
            ok.outcome,
            ok.decision,
            ok.reason,
            ok.risk_class,
            ok.supervision,
            ok.transport,
            ok.oauth_client_id,
            ok.session_user_id,
        ],
        ["m.t", "update", "tester", "fixtures", "doc-1", "ok", "completed", null, "structural", "oauth-mcp", "mcp", "client_selftest", "selftest-user"],
    );
    assert.ok(Number.isFinite(ok.duration_ms) && ok.duration_ms >= 0, "duration_ms is a non-negative number");
    assert.ok(!JSON.stringify(r.rows).includes(SECRET), "no argument value or answer field is stored");

    // refused by the aid's own answer
    r = recorder();
    await auditedCall({ recordAudit: r.recordAudit, session: oauth, mode: "oauth-mcp", tool: "m.t", parameters }, async (call) => {
        call.answer = { success: false, outcome: "remote-refused" };
    });
    assert.deepEqual([r.rows[0].outcome, r.rows[0].decision, r.rows[0].reason], ["refused", "refused", "remote-refused"]);

    // refused by the call path before the aid ran (no answer)
    r = recorder();
    await auditedCall({ recordAudit: r.recordAudit, session: oauth, mode: null, tool: "m.t", parameters: {} }, async (call) => {
        Object.assign(call, { outcome: "refused", reason: "access-denied" });
    });
    assert.deepEqual([r.rows[0].outcome, r.rows[0].reason, r.rows[0].document_id], ["refused", "access-denied", null]);

    // an error answer, and a local session (no OAuth client)
    r = recorder();
    await auditedCall({ recordAudit: r.recordAudit, session: { user_id: "selftest-local" }, mode: "operator-terminal", tool: "m.t", parameters: {} }, async (call) => {
        call.answer = { error: "boom " + SECRET };
    });
    assert.deepEqual([r.rows[0].outcome, r.rows[0].decision, r.rows[0].reason, r.rows[0].oauth_client_id], ["error", "failed", "error", LOCAL_CLIENT]);
    assert.ok(!JSON.stringify(r.rows).includes(SECRET), "no error message is stored");

    // a throw writes its row, then propagates
    r = recorder();
    await assert.rejects(
        auditedCall({ recordAudit: r.recordAudit, session: null, mode: null, tool: "m.t", parameters: {} }, async () => {
            throw new Error("selftest throw");
        }),
        /selftest throw/,
    );
    assert.deepEqual(
        [r.rows.length, r.rows[0].outcome, r.rows[0].reason, r.rows[0].oauth_client_id, r.rows[0].session_user_id],
        [1, "error", "exception", LOCAL_CLIENT, undefined],
    );

    // the outcome rule on its own
    assert.deepEqual(callOutcome(undefined), { outcome: "ok", reason: null });
    assert.deepEqual(callOutcome({ success: false }), { outcome: "refused", reason: "refused" });
}
