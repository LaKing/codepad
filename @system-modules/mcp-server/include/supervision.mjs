// @DOC The two `$function.risk` minting sites of the MCP boundary: operator-terminal (bound local principal) and remote OAuth (delegated, audited); every other session gets none
//
// Mechanism: module@mcp.mjs builds this once with the module context, the assistant context (its `resolveToolCall`,
// `targetStateDigest`, `targetPrecondition`), the token binding reader and the database's `recordToolAudit` run.
// toolServer.mjs asks `for(session)` per call and runs `mint` INSIDE the actor refresh, so the gate resolves the target
// under the caller's fresh grants. A minted result is `{risk, expect, change}` or `{refusal, risk_class}`.
// The terminal audit row of every call is written by include/callAudit.mjs, never here; this file writes only the remote
// `attempted` row. Decision (P5): a non-safe remote call is refused unless that row is stored first, so no mutation runs
// unrecorded; a safe data-write call (a draft patch) is recorded but not stopped by a missing row.
import { operatorTerminalApplies, operatorRiskRecord, operatorTargetRefusal, operatorLogLine } from "./operatorSupervision.mjs";
import { REMOTE_OAUTH, remoteOAuthApplies, remoteFallbackAllows, remotePolicyRefusal, remoteRiskRecord, remoteRefusal, remoteLogLine } from "./remoteSupervision.mjs";
import { auditTarget } from "./callAudit.mjs";

export function createSupervision({ ctx, AssistantPolicy, binding, recordAudit }) {
    const gateOf = () => (typeof AssistantPolicy?.resolveToolCall === "function" ? AssistantPolicy : null);
    const noted = new Set();
    const noteOnce = (key, line) => {
        if (!noted.has(key)) ctx.notice(line);
        noted.add(key);
    };

    // ─── OPERATOR-TERMINAL (include/operatorSupervision.mjs), always on for the bound local principal ──
    // No personality, no grant descriptor: on this transport the operator's approval IS the answer; the gate's TARGET
    // verdict is consulted unconditionally. Without the assistant module nothing is minted and the aids keep refusing.
    const operator = {
        mint: async ({ module, name, parameters }) => {
            const gate = gateOf();
            if (gate === null) {
                noteOnce(
                    "operator",
                    "Local MCP writes need the assistant module's risk gate, and it is not loaded on this thread — no confirmation can be minted, writes stay refused",
                );
                return { risk: null, expect: null, change: null };
            }
            const verdict = await gate.resolveToolCall({ grant: null, module, name, parameters });
            if (verdict.decision === "refuse-target") {
                ctx.notice(operatorLogLine({ module, name, gate: verdict, decision: "target-refused" }) + " — " + String(verdict.refusal?.outcome));
                return { refusal: operatorTargetRefusal({ module, name, parameters, refusal: verdict.refusal }), risk_class: verdict.class ?? null };
            }
            const risk = operatorRiskRecord(verdict, gate.targetStateDigest(verdict.targetState));
            const expect = gate.targetPrecondition(verdict.targetState);
            if (verdict.unclassified)
                ctx.err(
                    operatorLogLine({ module, name, gate: verdict, decision: risk.decision }) +
                        " — no classification row; treated as structural (fail closed). Classify it in @ai-modules/assistant/include/riskClassification.mjs",
                );
            else if (risk.decision === "confirmed") ctx.notice(operatorLogLine({ module, name, gate: verdict, decision: risk.decision }));
            return { risk, expect, change: changeOf(verdict) };
        },
    };

    // ─── REMOTE OAUTH (include/remoteSupervision.mjs) ──
    // module@mcp.mjs always passes a writer (hard database dependency); the missing-writer branch is this factory's
    // own fail-closed contract, which selftest@mcp/remote-supervision.mjs pins.
    const intentRow = (session, module, name, row) =>
        typeof recordAudit === "function"
            ? recordAudit({ tool: module + "." + name, supervision: REMOTE_OAUTH, transport: "mcp", oauth_client_id: session.oauth_client_id, ...row })
            : false;
    const remote = (session) => ({
        mint: async ({ tool, module, name, parameters }) => {
            const refused = (riskClass, refusal) => ({ refusal, risk_class: riskClass });

            const gate = gateOf();
            if (gate === null) {
                if (remoteFallbackAllows({ tool, module, name, parameters })) return { risk: null, expect: null, change: null };
                noteOnce(
                    "remote",
                    "Remote OAuth MCP calls outside the read-only tools need the assistant module's risk gate, and it is not loaded on this thread — they are refused",
                );
                return refused(null, remoteRefusal({ module, name, parameters, cause: "the server cannot classify this call on this thread" }));
            }
            const verdict = await gate.resolveToolCall({ grant: null, module, name, parameters });
            if (verdict.decision === "refuse-target") {
                ctx.notice(remoteLogLine({ module, name, gate: verdict, decision: "target-refused", session }) + " — " + String(verdict.refusal?.outcome));
                return refused(verdict.class ?? null, operatorTargetRefusal({ module, name, parameters, refusal: verdict.refusal }));
            }
            const policy = remotePolicyRefusal(verdict);
            if (policy !== null) {
                ctx.notice(remoteLogLine({ module, name, gate: verdict, decision: "refused", session }) + " — " + policy.outcome);
                return refused(verdict.class, remoteRefusal({ module, name, parameters, ...policy }));
            }
            const risk = remoteRiskRecord(verdict, gate.targetStateDigest(verdict.targetState), session.oauth_client_id);
            const minted = { risk, expect: gate.targetPrecondition(verdict.targetState), change: changeOf(verdict) };
            if (risk.class === "safe" && tool?.category !== "data-write") return minted;

            ctx.notice(remoteLogLine({ module, name, gate: verdict, decision: risk.decision, session }));
            const intent = await intentRow(session, module, name, { ...auditTarget(parameters), decision: "attempted", outcome: null, risk_class: risk.class });
            if (intent !== true && risk.class !== "safe")
                return refused(
                    risk.class,
                    remoteRefusal({
                        module,
                        name,
                        parameters,
                        outcome: "audit-unavailable",
                        cause: "the audit log could not record this change, and a remote change is never made unrecorded",
                    }),
                );
            return minted;
        },
    });

    return {
        // "operator-terminal", "oauth-mcp" or null: which boundary sentence a listing appends, and which minter runs.
        modeOf: (session) => (operatorTerminalApplies({ binding: binding(), session }) ? "operator-terminal" : remoteOAuthApplies({ session }) ? REMOTE_OAUTH : null),
        for(session) {
            const mode = this.modeOf(session);
            return mode === "operator-terminal" ? operator : mode === REMOTE_OAUTH ? remote(session) : null;
        },
    };
}

function changeOf(verdict) {
    const bytes = verdict.targetState?.verbatim?.source?.bytes;
    return typeof bytes === "string" && bytes.length > 0 ? bytes : null;
}
