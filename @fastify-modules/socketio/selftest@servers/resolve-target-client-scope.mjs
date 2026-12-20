// @DOC Selftest (issue 0713#001, updated by admin-assistant-actor-identity): resolveTargetClient's
// IN-APP fast path must user-scope the model-supplied target `sid` against the AMBIENT actor. On a
// shared in-app thread many users' sockets coexist, so admitting any resolvable sid let an assistant
// capture/drive another user's live session. The scope source changed: it used to be a `callerSid`
// PARAMETER, which is itself an identity input the caller chooses (invariant N — outside a transport
// dispatch nothing accepts a credential from which authority is derived). It is now the ambient
// user_id the socket transport established. Injects stub sockets into ß.io.sockets.sockets (what
// ß.sid reads); removes them in finally. `this` is the socketio module context.
export const system = true;

export default async function () {
    const sockets = ß.io?.sockets?.sockets;
    if (!sockets || typeof sockets.set !== "function") return; // no real socket.io on this thread — skip

    const rnd = () => Math.random().toString(36).slice(2, 8);
    const sidA1 = "st001_a1_" + rnd(), sidA2 = "st001_a2_" + rnd(), sidB = "st001_b_" + rnd();
    const userA = "st001_userA_" + rnd(), userB = "st001_userB_" + rnd();
    // ß.sid(sid) reads ß.io.sockets.sockets.get(sid) and surfaces .user_id from socket.data.
    sockets.set(sidA1, { data: { user_id: userA }, emit: () => {} });
    sockets.set(sidA2, { data: { user_id: userA }, emit: () => {} });
    sockets.set(sidB, { data: { user_id: userB }, emit: () => {} });

    try {
        // `as(user)` stands in for what channelio / fox:message do at the inbound dispatch:
        // establish the authenticated socket user as the ambient actor.
        const as = (user_id, o) => ß.context.run({ user_id, permissions: {}, groups: [] }, () => this.run.resolveTargetClient(o));

        // (1) actor A → its OWN socket: admitted.
        let r = await as(userA, { sid: sidA1 });
        if (!r.ok || r.sid !== sidA1) throw new Error("case1: a caller must be able to target its own socket, got " + JSON.stringify(r));

        // (2) actor A → A's SECOND socket (same user, other tab/device): admitted.
        r = await as(userA, { sid: sidA2 });
        if (!r.ok || r.sid !== sidA2) throw new Error("case2: a caller must reach its same-user socket, got " + JSON.stringify(r));

        // (3) actor A → user B's socket: REFUSED (the defect — was admitted by bare ß.sid truthiness).
        r = await as(userA, { sid: sidB });
        if (r.ok) throw new Error("case3: cross-user socket targeting must be refused (0713#001)");

        // (4) NO ambient actor at all, in-app (no session): the fast path must not admit any socket.
        //     This is the actor-identity fail-closed case — previously expressed as "no callerSid".
        r = await ß.context.run({ permissions: {}, groups: [] }, () => this.run.resolveTargetClient({ sid: sidB }));
        if (r.ok) throw new Error("case4: without an ambient actor the fast path must not admit a target socket");

        // (5) `session` is a routing HINT, never an authority selector: a fabricated session
        //     naming user B (or claiming seeAll) must not widen the in-app fast path for actor A.
        r = await as(userA, { sid: sidB, session: { user_id: userB, seeAll: true } });
        if (r.ok) throw new Error("case5: a supplied session must not override ambient user scoping on the fast path");
    } finally {
        sockets.delete(sidA1);
        sockets.delete(sidA2);
        sockets.delete(sidB);
    }
}
