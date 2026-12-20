// @DOC Pins operator-terminal supervision of the local MCP transport: it is decided from server state only and needs no setting, and the minted record has the shape the aid gate reads
/* @DOC
Owner decision 2026-09-30 (`include/operatorSupervision.mjs`): the bound local
principal reads and writes out of the box, on every deployment. Three legs here:

1. NO SETTING. The config module ships no `supervision` key, and the decision
   takes no config input at all — so there is nothing an instance could forget
   to set, and nothing it could set to turn the writes off short of `enabled`.
2. THE DECISION reads the token binding and the admitted session's identity, and
   nothing else: an OAuth session, a foreign user_id and a missing binding each
   answer false; a session flag is neither read nor needed.
3. THE RECORD carries what `database-write`'s `prepare()` demands: a container
   with `decision === "confirmed"` for a non-safe class, a digest, and it is
   distinguishable from an in-chat confirmation (`mode`, `transport`).

The real-route round trip (leg 4) writes through the database and lives in
`@system-modules/mcp-principal/selftest@mcp/operator-supervision-route.mjs`.
*/
import assert from "node:assert/strict";
import localAccessConfig from "../config/localAccess.mjs";
import { OPERATOR_TERMINAL, operatorTerminalApplies, operatorRiskRecord, operatorTargetRefusal, OPERATOR_TERMINAL_NOTE } from "../include/operatorSupervision.mjs";

const DB = "tester";
const COL = "fixtures";

export default async function operatorSupervision() {
    // ── 1. no setting ─────────────────────────────────────────────────────
    const shipped = localAccessConfig().defaults;
    assert.equal(Object.hasOwn(shipped, "supervision"), false, "there is no supervision setting — the local principal's writes work out of the box");
    assert.equal(OPERATOR_TERMINAL, "operator-terminal");

    // ── 2. the decision reads server state only ───────────────────────────
    const binding = { token: "a".repeat(64), user_id: "bound-principal" };
    const local = { user_id: "bound-principal", user_name: "MCP local principal", permissions: ["data-write"] };
    assert.equal(operatorTerminalApplies({ binding, session: local }), true, "the bound local principal is always covered");
    assert.equal(operatorTerminalApplies({ binding, session: local, localAccess: { supervision: "none" } }), true, "a leftover config key switches nothing off");
    assert.equal(operatorTerminalApplies({ binding, session: { ...local, oauth_client_id: "client-1" } }), false, "an OAuth session is never operator-supervised");
    assert.equal(operatorTerminalApplies({ binding, session: { ...local, user_id: "somebody-else" } }), false, "only the bound principal");
    assert.equal(operatorTerminalApplies({ binding: { token: binding.token }, session: local }), false, "an unbound token covers nobody");
    assert.equal(operatorTerminalApplies({ binding, session: null }), false);
    assert.equal(operatorTerminalApplies({ binding, session: { user_id: "somebody-else", supervision: OPERATOR_TERMINAL } }), false, "a session flag selects nothing");

    // ── 3. the record the aid gate reads ─────────────────────────────────
    const structural = operatorRiskRecord({ class: "structural", unclassified: false }, "diffHash=abc|rev=3");
    assert.equal(structural.decision, "confirmed");
    assert.equal(structural.targetDigest, "diffHash=abc|rev=3");
    assert.equal(structural.mode, OPERATOR_TERMINAL);
    assert.equal(structural.transport, "mcp");
    assert.equal(Object.isFrozen(structural), true);
    const safe = operatorRiskRecord({ class: "safe" }, "-");
    assert.equal(safe.decision, "execute", "a safe call is not 'confirmed' by anybody");
    const unresolved = operatorRiskRecord({ class: "destructive" }, undefined);
    assert.equal(unresolved.targetDigest, "-", "no state ⇒ the digest the aid refuses as diff-not-composable");
    const fallback = operatorRiskRecord(null, null);
    assert.equal(fallback.class, "structural");
    assert.equal(fallback.unclassified, false);
    const refusal = operatorTargetRefusal({ module: "database", name: "database-write", parameters: { operation: "updateDocument", database: DB, collection: COL, id: "x" }, refusal: { outcome: "not-found", cause: "there is no document with that id." } });
    assert.equal(refusal.success, false);
    assert.equal(refusal.outcome, "not-found");
    assert.match(refusal.error, /database\.database-write \/ updateDocument refused on tester\/fixtures#x — there is no document with that id\./);
    assert.ok(OPERATOR_TERMINAL_NOTE.length > 0 && OPERATOR_TERMINAL_NOTE.length < 600);
}
