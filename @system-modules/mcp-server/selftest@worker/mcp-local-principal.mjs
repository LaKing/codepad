// @DOC The local MCP principal model, offline: an unbound or provider-less credential is refused; a resolved store that is not the bound active account fails closed (deletion, deactivation, mismatch); cross-user targeting exists only with the explicit grant; SYSTEM is never an outcome; `mcp-token.mjs bind` binds once, rotation preserves the binding, and a bound token reports as such. The creation plan is pinned by mcp-principal/selftest@worker/principal-plan.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { principalOutcome, TARGETING_PERMISSION, validateLocalRequest } from "../include/localAuth.mjs";
// The operator's token tool lies outside every module: reached from the project root, where operators run it.
const { manageToken } = await import(pathToFileURL(path.join(ß.CWD, "@boilerplate/tooling/mcp-token.mjs")).href);

export default async function () {
    // principal resolution outcomes (what refreshAmbientActor hands back per request)
    assert.match(principalOutcome(null, "u1").error, /could not be resolved/);
    assert.match(principalOutcome({ user_id: null, permissions: {}, groups: [] }, "u1").error, /missing or inactive/, "deleted or deactivated account → closed");
    assert.match(principalOutcome({ user_id: "u2", permissions: {} }, "u1").error, /missing or inactive/, "a different account is not the principal");
    let outcome = principalOutcome({ user_id: "u1", permissions: { "database-administration": true } }, "u1");
    assert.deepEqual(outcome, { ok: true, targeting: false }, "database administration does not imply cross-user targeting");
    outcome = principalOutcome({ user_id: "u1", permissions: { [TARGETING_PERMISSION]: true } }, "u1");
    assert.equal(outcome.targeting, true, "only the explicit grant enables targeting");
    assert.equal(TARGETING_PERMISSION, "user-impersonation");
    // group-grant removal during a session: the next request's fresh store simply lacks the grant
    assert.equal(principalOutcome({ user_id: "u1", permissions: {} }, "u1").ok, true, "an active account with no grants is still the principal; tools then deny on their own gates");

    // admission never yields SYSTEM-selecting fields
    const token = "a".repeat(64);
    const request = { ip: "127.0.0.1", socket: { remoteAddress: "127.0.0.1" }, headers: { authorization: "Bearer " + token }, query: {}, raw: { rawHeaders: ["Authorization", "Bearer " + token] } };
    const admitted = validateLocalRequest(request, { binding: { token, user_id: "u1" }, localAccess: {} });
    assert.equal(admitted.valid, true);
    assert.equal(admitted.trustedLocal, undefined);
    // No field of the admission result can select authority: no trust verdict, no
    // system marker, only an identity plus the category ceiling.
    assert.deepEqual(Object.keys(admitted).sort(), ["principal", "session", "valid"]);
    assert.deepEqual(Object.keys(admitted.session).sort(), ["permissions", "user_id", "user_name"]);
    assert.equal("trustedLocal" in admitted, false);
    assert.match(validateLocalRequest(request, { binding: { token }, localAccess: {} }).error, /not bound/);
    assert.match(validateLocalRequest(request, { binding: { token, user_id: "u1" }, localAccess: {}, principalProvider: false }).error, /no principal provider/);

    // token tool: bind once, rotation keeps the binding, check reports it
    const base = await mkdtemp(path.resolve("runtime/temporary/mcp-principal-"));
    try {
        const root = path.join(base, "p");
        await mkdir(path.join(root, "@boilerplate"), { recursive: true });
        await writeFile(path.join(root, "@boilerplate", "version"), "0\n");
        assert.equal((await manageToken("check", root)).outcome, "missing");
        assert.equal((await manageToken("provision", root)).outcome, "provisioned");
        assert.equal((await manageToken("check", root)).outcome, "present-unbound");
        assert.equal((await manageToken("bind", root, "")).outcome, "refused");
        assert.equal((await manageToken("bind", root, "u1")).outcome, "bound");
        const file = path.join(root, "secrets", "mcp-local-token.json");
        const bound = JSON.parse(await readFile(file, "utf8"));
        assert.equal(bound.user_id, "u1");
        assert.match(bound.token, /^[a-f0-9]{64}$/);
        assert.equal((await manageToken("bind", root, "u1")).outcome, "already-bound");
        assert.equal((await manageToken("bind", root, "u2")).outcome, "refused", "rebinding is not automatic");
        assert.equal((await manageToken("rotate", root)).outcome, "rotated");
        const rotated = JSON.parse(await readFile(file, "utf8"));
        assert.equal(rotated.user_id, "u1", "rotation keeps the principal binding");
        assert.notEqual(rotated.token, bound.token);
        assert.equal((await manageToken("check", root)).outcome, "present-bound");
        assert.equal((await manageToken("provision", root)).outcome, "preserved");
    } finally { await rm(base, { recursive: true, force: true }); }
}
