// @DOC The session binding of one connecting socket (hooks@servers/socketio.init.mjs): check() decides whether the presented HTTP session may be trusted and refuses it otherwise (identity stripped, stored session revoked, socket disconnected); checkRefusedSocket() applies the same check to a socket the socket hook did not admit.
/* global đ */
import { readHttpSession, revokeHttpSession } from "./http-session.mjs";
import { endSessionSocket } from "./revoke-session.mjs";

// httpSessionId is the identity the handshake pinned before its first await; revocation acts only on that session.
export function socketSessionBinding({ fastify, socket, signedId, httpSessionId, verify, revoke, notice }) {
    const refuse = async (user_id) => {
        notice(user_id);
        for (const key of Object.keys(socket.data)) delete socket.data[key];
        socket.data.permissions = {};
        socket.data.groups = [];
        try { await revokeHttpSession(fastify, signedId, httpSessionId, revoke); }
        catch (error) { đ(error, "socket session refusal: stored session not revoked"); }
        endSessionSocket(socket);
    };
    // A verify fault is not a refusal: the socket goes without the session-ended signal, the stored session stays.
    const fault = (error) => {
        đ(error, "socket session binding check failed");
        socket.disconnect(true);
    };
    // true: the session may be trusted. false: it was refused or the check faulted, and the socket is disconnected.
    const check = async (session) => {
        let holds;
        try { holds = await verify(session); }
        catch (error) { fault(error); return false; }
        if (holds) return true;
        await refuse(session.user_id);
        return false;
    };
    return { check, refuse, fault };
}

// Admission (the socket hook) and the binding are independent: a socket refused for lack of thread access may still
// present a stale-generation session, which must be revoked too, not merely left behind with the dropped socket.
export async function checkRefusedSocket({ fastify, signedId, getPlainSession, binding }) {
    if (!signedId) return;
    const presented = getPlainSession(await readHttpSession(fastify, signedId));
    if (presented?.user_id) await binding.check(presented);
}
