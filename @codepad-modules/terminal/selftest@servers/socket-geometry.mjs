// @DOC Regression test for the geometry RELAY in socket/Terminal.mjs — that the `resize` op keeps no
// check of its own, answers with the NEGOTIATED size rather than the reported one, and that workspace
// authorization and viewer membership both still gate it.
//
// The store-level ingress is covered by session-geometry.mjs; this test exists because the socket op
// is where the client actually arrives, and because deleting its old `!cols || !rows` check is only
// safe if the store's refusal really surfaces through the relay. It drives the REAL handler factory —
// imported as a file, like the store next door — with a stub socket, so `authorize`, the `error()`
// wrapper and the store call are the shipped ones.
//
// Skipped where there is no socket.io: the handler's first statement is
// `ß.io.sockets.sockets.get(sid)`, and `selftest@servers/` also loads on threads that serve no
// sockets. On the codepad thread — the one that serves terminals — it runs for real.
//
// Safe on a live thread: the fixture workspace name is randomised, so the stub socket's
// `data.workspace` binds it to a workspace no real session and no real socket belongs to; the stub is
// removed in the epilogue (the pattern socketio/selftest@servers and channelio's selftests use); the
// PTY is `cat`; and the session is destroyed in the epilogue with its mirror file. It writes no
// documents, so the fixture-lifecycle helper does not apply.
import socketHandler from "../socket/Terminal.mjs";

function assert(condition, message) {
    if (!condition) throw new Error("socket-geometry: " + message);
}

export default async function () {
    const sockets = ß.io?.sockets?.sockets;
    if (!sockets || typeof sockets.set !== "function") return; // no socket.io on this thread — skip

    const TerminalSessions = this.store.TerminalSessions;
    const workspace = "selftest-socket-geometry-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
    const sessionId = workspace + ":term:1";
    const foreignId = "selftest-socket-geometry-elsewhere:term:1";
    const sid = workspace + "-socket";
    const peer = workspace + "-peer";

    const emitted = [];
    sockets.set(sid, {
        data: { workspace },
        on: () => {},
        emit: (event, payload) => emitted.push({ event, payload }),
    });

    const geometryOf = () => {
        const info = TerminalSessions.get(sessionId);
        assert(info !== null, "the fixture session disappeared");
        return { cols: info.cols, rows: info.rows };
    };

    try {
        const ops = (await socketHandler.call(this, { _id: null, sid, lang: "en" })).on();

        // --- attach creates the session at the reported geometry ---------------------------------
        const attached = await ops.attach({ sessionId, shell: "cat", cols: 120, rows: 40 });
        assert(!attached.error, "attach through the socket failed: " + attached.error);
        assert(attached.cols === 120 && attached.rows === 40, `attach did not size the pty (${attached.cols}x${attached.rows})`);

        // --- resize relays and answers with the session's size -----------------------------------
        const resized = await ops.resize({ sessionId, cols: 100, rows: 30 });
        assert(!resized.error, "a valid resize was refused: " + resized.error);
        assert(resized.cols === 100 && resized.rows === 30, `resize answered ${resized.cols}x${resized.rows}, expected the session's 100x30`);
        assert(geometryOf().cols === 100, "the relayed resize did not reach the session");

        // --- with a smaller peer attached, the answer is the NEGOTIATED size, not the reported one -
        // This is the whole reason the op's answer is worth asserting: a client that reads it as
        // "the size I asked for" is wrong the moment a second browser is looking at the session.
        TerminalSessions.getOrCreate({ sessionId, shell: "cat", cols: 80, rows: 20, sid: peer });
        const negotiated = await ops.resize({ sessionId, cols: 200, rows: 60 });
        assert(!negotiated.error, "a valid resize was refused while a peer was attached: " + negotiated.error);
        assert(negotiated.cols === 80 && negotiated.rows === 20, `resize answered ${negotiated.cols}x${negotiated.rows}, expected the negotiated 80x20`);
        TerminalSessions.detach(sessionId, peer);
        assert(geometryOf().cols === 200 && geometryOf().rows === 60, "detaching the smaller peer did not give the room back");

        // --- everything below is an expected failure path: keep the red lines out of project.log --
        const { errors } = await ß.selftest.captureErrors(async () => {
            // The socket layer keeps NO geometry check of its own; the store's refusal is what the
            // client sees. `1.5` is the shape the deleted `!cols || !rows` test let straight through.
            const invalid = await ops.resize({ sessionId, cols: 1.5, rows: 30 });
            assert(!!invalid.error, "a fractional geometry was not refused through the relay");
            assert(geometryOf().cols === 200 && geometryOf().rows === 60, "a refused resize moved the session anyway");

            const zero = await ops.resize({ sessionId, cols: 0, rows: 0 });
            assert(!!zero.error, "a zero geometry was not refused through the relay");

            // Workspace authorization is unchanged and still comes first: a session outside this
            // socket's bound workspace is refused before the store is reached at all.
            const foreign = await ops.resize({ sessionId: foreignId, cols: 100, rows: 30 });
            assert(!!foreign.error, "a resize for another workspace's session was not refused");
            assert(TerminalSessions.get(foreignId) === null, "a refused cross-workspace resize touched a session");

            // Membership: authorization is not attachment. After detaching, the same authorized
            // socket may no longer constrain the session's shared size.
            await ops.detach({ sessionId });
            const detached = await ops.resize({ sessionId, cols: 90, rows: 25 });
            assert(!!detached.error, "a resize from a detached socket was not refused");
            assert(geometryOf().cols === 200 && geometryOf().rows === 60, "a resize from a detached socket moved the session");
        });
        // The relay reports through the module's `error()`, so each refusal above is one red report
        // that the operational log must not carry — and the test must not silently stop producing.
        assert(errors.length >= 4, `expected the four refusals to be reported, captured ${errors.length}`);
    } finally {
        TerminalSessions.destroy(sessionId);
        sockets.delete(sid);
    }

    assert(TerminalSessions.get(sessionId) === null, "the fixture session was not cleaned up");
    assert(!sockets.has(sid), "the stub socket was left in ß.io");
}
