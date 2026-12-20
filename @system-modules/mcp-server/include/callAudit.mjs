// @DOC The one audit row of every MCP tools/call: who (user, OAuth client or "local"), which tool and target, the risk class, the outcome (ok, refused, error) and the duration, written to system.audit_log whatever the call path.
//
// Mechanism: toolServer.mjs wraps the whole tools/call handler in auditedCall, INSIDE refreshAmbientActor, so the
// row carries the caller's fresh grants (database include/auditLedger.mjs actorFields). The call path reports what
// only it knows on the `call` object: `risk_class` (from the supervision minter), `answer` (the aid's own answer,
// before the MCP formatting) and, for a refusal that has no aid answer (`access-denied`, `unknown-tool`), `outcome`
// and `reason`. Every other outcome is read from `answer`.
// `recordAudit` is the database's run/recordToolAudit; it never throws, so a lost row never changes the answer.
// Decision: no parameter payload, aid answer or error message is stored (AC2); only the target ids below. The remote
// `attempted` row (include/supervision.mjs) is the only other MCP row.

export const LOCAL_CLIENT = "local";

// The `decision` vocabulary of the ledger's tool rows, kept beside `outcome` for the rows written before it existed.
const DECISION = { ok: "completed", refused: "refused", error: "failed" };

function isContainer(o) {
    return Object.prototype.toString.call(o) === "[object Object]";
}

const nonEmpty = (v) => typeof v === "string" && v.trim() !== "";

// The audit target of a call, read from its arguments (and from the result for a create, which mints the id).
export function auditTarget(parameters, result) {
    const p = isContainer(parameters) ? parameters : {};
    const id = nonEmpty(p.id) ? p.id : isContainer(result) && nonEmpty(result.id) ? result.id : null;
    return { tool_operation: nonEmpty(p.operation) ? p.operation : null, database: p.database, collection: p.collection, document_id: id };
}

// The outcome of a finished call, from the aid's answer: the write aids refuse with `{success: false, outcome}`.
export function callOutcome(result) {
    if (isContainer(result) && result.success === false) return { outcome: "refused", reason: nonEmpty(result.outcome) ? result.outcome : "refused" };
    if (isContainer(result) && nonEmpty(result.error)) return { outcome: "error", reason: "error" };
    return { outcome: "ok", reason: null };
}

// Runs `run(call)` and writes exactly one row when it settles, a throw included (rethrown after the row).
export async function auditedCall({ recordAudit, session, mode, tool, parameters }, run) {
    const started = Date.now();
    const call = { risk_class: null, outcome: null, reason: null, answer: undefined };
    try {
        return await run(call);
    } catch (error) {
        if (call.outcome === null) Object.assign(call, { outcome: "error", reason: "exception" });
        throw error;
    } finally {
        const settled = call.outcome === null ? callOutcome(call.answer) : { outcome: call.outcome, reason: call.reason };
        await recordAudit({
            tool,
            ...auditTarget(parameters, call.answer),
            ...settled,
            decision: DECISION[settled.outcome],
            risk_class: call.risk_class,
            supervision: mode,
            transport: "mcp",
            oauth_client_id: nonEmpty(session?.oauth_client_id) ? session.oauth_client_id : LOCAL_CLIENT,
            // The fail-closed refresh drops the context's user (an account removed after admission); the session keeps it.
            session_user_id: session?.user_id,
            duration_ms: Date.now() - started,
        });
    }
}
