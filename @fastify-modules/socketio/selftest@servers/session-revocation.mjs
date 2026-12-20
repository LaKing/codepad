// @DOC Session revocation erases cached authority only for matching verified identities, then signals session-ended, then cuts the socket, all in one synchronous pass.
import assert from "node:assert/strict";
import { revokeSessionSockets } from "../include/revoke-session.mjs";
export default async function () {
    const socket = id => ({ data: { httpSessionId: id, user_id: "user", permissions: { admin: true }, getSession: () => ({ user_id: "user" }) }, log: [],
        emit(event) { this.log.push([event, { ...this.data }]); }, disconnect(close) { this.disconnected = true; this.log.push(["disconnect", close]); } });
    const connected = socket("gone");
    const initializing = socket("gone");
    const other = socket("keep");
    revokeSessionSockets([connected, initializing, other], "gone");
    for (const target of [connected, initializing]) {
        assert.equal(target.disconnected, true);
        assert.deepEqual(target.data, { permissions: {}, groups: [] });
        // The signal leaves after the authority is gone and before the cut; revokeSessionSockets was not awaited above.
        assert.deepEqual(target.log, [["session-ended", { permissions: {}, groups: [] }], ["disconnect", true]]);
    }
    assert.equal(other.disconnected, undefined);
    assert.deepEqual(other.log, [], "a socket of another session gets no signal");
}
