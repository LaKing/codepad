// @DOC Selftest: an authenticator's `sidHook: false` skips the sid hook and never reaches the client; without it the sid hook runs, and the marker alone admits nothing.
import assert from "node:assert/strict";
import { clientAuthentication, runsSidHook } from "../include/socketAdmission.mjs";

// Fixture answers only: the rule names no authenticator, so it holds with or without any module that uses the marker.
export default async function () {
    const plain = { "fixture-device": true, sidHook: false, extra: 1 };
    assert.equal(runsSidHook(plain), false, "sidHook: false skips the sid hook");
    assert.deepEqual(clientAuthentication(plain), { "fixture-device": true, extra: 1 }, "the marker is not sent to the client");
    assert.equal(Object.hasOwn(plain, "sidHook"), true, "the server-side answer itself is left intact");

    for (const answer of [{ "thread-access": true }, {}, { sidHook: true }, { sidHook: undefined }, null, undefined]) {
        assert.equal(runsSidHook(answer), true, "the sid hook runs unless an authenticator answers sidHook: false — " + JSON.stringify(answer));
    }
    const ordinary = { "thread-access": true };
    assert.equal(clientAuthentication(ordinary), ordinary, "an answer without the marker is sent unchanged");

    // socketio.init admits on any `true` value: the marker is `false`, so it cannot admit a socket by itself.
    assert.equal(Object.values({ sidHook: false }).includes(true), false);
}
