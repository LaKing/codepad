// @DOC Origin credential checks refuse rotation, revocation and close-during-refresh without resurrecting old approvals or returning principal grants.
import assert from "node:assert/strict";
import { createSessionOrigins } from "../include/sessionOrigins.mjs";
import { localCredential } from "../include/localAuth.mjs";

export default async function () {
    let config = { binding: { token: "a".repeat(64), user_id: "alice" }, localAccess: { permissions: ["basic"] }, principalProvider: true };
    const evidence = localCredential(config.binding, () => config);
    assert.equal(JSON.stringify(evidence).includes(config.binding.token), false);
    assert.deepEqual(evidence.revalidate(), { user_id: "alice", permissions: ["basic"] });
    for (const change of [
        { principalProvider: false },
        { localAccess: { enabled: false } },
        { binding: { token: "b".repeat(64), user_id: "alice" } },
        { binding: { token: "a".repeat(64), user_id: "bob" } },
        { binding: undefined },
    ]) {
        const original = config;
        config = { ...config, ...change };
        assert.equal(evidence.revalidate(), null);
        config = original;
    }
    let time = 0;
    let active = true;
    let afterRefresh = () => {};
    const origins = createSessionOrigins({ ttl: 60, now: () => time, resolvePrincipal: async (actor) => {
        await afterRefresh();
        return active ? { user_id: actor, permissions: { secretGrant: true } } : {};
    } });
    const entry = { owner: { actor: "alice", client: null }, lastActive: time };
    origins.bind(entry, evidence);
    const origin = entry.origin;
    assert.equal(await origins.revalidate(origin, "bob"), null);
    const result = await origins.revalidate(origin, "alice");
    assert.deepEqual(result, { actor: "alice", categories: ["basic"] });
    assert.ok(Object.isFrozen(result) && Object.isFrozen(result.categories));
    origins.bind(entry, localCredential(config.binding, () => config));
    assert.equal(entry.origin, origin, "same credential keeps the origin");
    afterRefresh = () => { config.localAccess.permissions = ["ui-read"]; };
    assert.deepEqual((await origins.revalidate(origin, "alice")).categories, ["ui-read"], "ceiling is read after principal refresh");
    afterRefresh = () => origins.forget(entry);
    assert.equal(await origins.revalidate(origin, "alice"), null, "close during refresh refuses");
    afterRefresh = () => {};
    origins.bind(entry, evidence);
    assert.notEqual(entry.origin, origin);
    const revokedOrigin = entry.origin;
    active = false;
    assert.equal(await origins.revalidate(revokedOrigin, "alice"), null);
    active = true;
    assert.equal(await origins.revalidate(revokedOrigin, "alice"), null, "reactivation cannot revive a revoked origin");

    origins.bind(entry, evidence);
    const beforeRotation = entry.origin;
    afterRefresh = () => {
        config.binding = { token: "b".repeat(64), user_id: "alice" };
        origins.bind(entry, localCredential(config.binding, () => config));
    };
    assert.equal(await origins.revalidate(beforeRotation, "alice"), null, "rotation during refresh refuses");
    assert.equal(origins.exists(entry.origin, "alice"), true, "an old verifier cannot revoke the new origin");
    afterRefresh = () => {};
    assert.ok(await origins.revalidate(entry.origin, "alice"));
    const latest = entry.origin;
    time = 61;
    assert.equal(await origins.revalidate(latest, "alice"), null);
    time = 0;
    assert.equal(await origins.revalidate(latest, "alice"), null, "observed expiry is irreversible");
    for (const credential of [null, { key: "throw", revalidate: () => { throw new Error("unavailable"); } },
        { key: "foreign", revalidate: () => ({ user_id: "bob", permissions: ["*"] }) },
        { key: "malformed", revalidate: () => ({ user_id: "alice", permissions: "*" }) }]) {
        origins.bind(entry, credential);
        assert.equal(await origins.revalidate(entry.origin, "alice"), null);
    }
    origins.bind(entry, localCredential(config.binding, () => config));
    afterRefresh = () => { throw new Error("principal provider unavailable"); };
    assert.equal(await origins.revalidate(entry.origin, "alice"), null);
}
