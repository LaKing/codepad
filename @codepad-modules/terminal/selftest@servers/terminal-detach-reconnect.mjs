// @DOC Regression test for vue/detachViewer.mjs — that a pane unmounted by a socket drop does not detach the
// viewer its replacement attaches after the reconnect. The client wrapper's emit waits for a disconnected
// socket to reconnect and then sends under the new sid, so the old pane's detach used to reach the server
// under the replacement's sid. The deferred emit is released by hand, so both orderings are forced: the
// stale detach delivered before the replacement attach and after it. Either way the replacement must stay a
// viewer, receive output and have its geometry report accepted. The second ordering is also run with the
// old unconditional emit and must lose the viewer, so the scenario really exercises the race. A detach on
// an unchanged connection must still remove that viewer and leave another one alone.
//
// The server side is a model of store@servers/TerminalSessions.mjs viewer membership (attach adds the sid,
// detach and disconnect delete it, data goes to viewers only, reportGeometry refuses a non-viewer); the
// real store needs node-pty and the framework, and its membership rules are covered by session-geometry.mjs.
// The client's $socket.emit has the wrapper's exact shape (socketio-client/vue/Client.mjs):
// `if (!socket.connected) await connection(); socket.emit(...)`. Pure: no PTY, no socket.io, no I/O.
import { detachViewer } from "../vue/detachViewer.mjs";

function assert(condition, message) {
    if (!condition) throw new Error("terminal-detach-reconnect: " + message);
}

const SESSION = "ws:term:1";

function server() {
    const viewers = new Set();
    return {
        viewers,
        handle(sid, event) {
            if (event === "attach") viewers.add(sid);
            else if (event === "detach") viewers.delete(sid);
            else if (event === "resize") return viewers.has(sid) ? { success: true } : { error: "Not attached to this session" };
            return { success: true };
        },
        disconnect(sid) {
            viewers.delete(sid);
        },
        // The sids a live chunk is delivered to.
        output() {
            return [...viewers];
        },
    };
}

// A socket.io client socket (the same object across reconnects, a new id each time) with the wrapper's emit.
// A deferred emit waits until the test calls `deliverQueued()`, standing in for the wrapper's 100 ms poll.
function client(srv, name) {
    let n = 0;
    let waiters = [];
    const socket = {
        connected: true,
        id: `${name}-${n}`,
        emit: (event, payload) => srv.handle(socket.id, event, payload),
    };
    const connection = () => new Promise((resolve) => waiters.push(resolve));
    const $socket = {
        emit: async (event, ...a) => {
            if (!socket.connected) await connection();
            return socket.emit(event, ...a);
        },
    };
    return {
        socket,
        $socket,
        drop() {
            socket.connected = false;
            srv.disconnect(socket.id);
        },
        reconnect() {
            socket.id = `${name}-${++n}`;
            socket.connected = true;
        },
        async deliverQueued() {
            const ready = waiters;
            waiters = [];
            for (const resolve of ready) resolve();
            // Let the resumed emits run to completion.
            for (let i = 0; i < 5; i++) await Promise.resolve();
        },
    };
}

const oldDetach = ($socket, socket, sessionId) => $socket.emit("detach", { sessionId });

// A pane attached on a connection that drops; the app unmounts it (detach) while disconnected, remounts
// after the reconnect and attaches again. `detachBeforeAttach` picks when the queued detach is delivered.
async function reconnect(detach, detachBeforeAttach) {
    const srv = server();
    const c = client(srv, "a");
    await c.$socket.emit("attach", { sessionId: SESSION });
    c.drop();
    detach(c.$socket, c.socket, SESSION);
    c.reconnect();
    if (detachBeforeAttach) await c.deliverQueued();
    await c.$socket.emit("attach", { sessionId: SESSION });
    if (!detachBeforeAttach) await c.deliverQueued();
    return {
        subscribed: srv.viewers.has(c.socket.id),
        receives: srv.output().includes(c.socket.id),
        resize: await c.$socket.emit("resize", { sessionId: SESSION, cols: 80, rows: 24 }),
    };
}

export default async function () {
    // --- AC1: a stale detach, before or after the replacement attach ----------------------------------------
    for (const before of [true, false]) {
        const label = before ? "detach before re-attach" : "detach after re-attach";
        const r = await reconnect(detachViewer, before);
        assert(r.subscribed, `${label}: the replacement viewer was removed`);
        assert(r.receives, `${label}: the replacement viewer gets no output`);
        assert(r.resize.success === true, `${label}: the replacement's resize was refused: ${JSON.stringify(r.resize)}`);
    }

    // --- negative control: the old unconditional detach loses the replacement viewer ------------------------
    const old = await reconnect(oldDetach, false);
    assert(!old.subscribed && !old.receives, "old detach: the race did not remove the replacement viewer");
    assert(old.resize.error === "Not attached to this session", "old detach: the resize was not refused");

    // --- AC2: an intentional detach on an unchanged connection ----------------------------------------------
    const srv = server();
    const a = client(srv, "a");
    const b = client(srv, "b");
    await a.$socket.emit("attach", { sessionId: SESSION });
    await b.$socket.emit("attach", { sessionId: SESSION });
    const sid = a.socket.id;
    assert(detachViewer(a.$socket, a.socket, SESSION) === true, "intentional detach: nothing was sent");
    // Sent at once, not deferred: nothing is queued, and the viewer is gone before any await.
    assert(!srv.viewers.has(sid), "intentional detach: the viewer is still attached");
    assert(a.socket.id === sid && !srv.output().includes(sid), "intentional detach: the viewer still gets output");
    assert(srv.viewers.has(b.socket.id) && srv.output().includes(b.socket.id), "intentional detach: another viewer was affected");
    const refused = await a.$socket.emit("resize", { sessionId: SESSION, cols: 80, rows: 24 });
    assert(refused.error === "Not attached to this session", "intentional detach: a report from the detached viewer was accepted");
}
