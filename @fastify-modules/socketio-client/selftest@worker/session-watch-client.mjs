// @DOC The page's session watch leaves the page only on the session-ended signal, never on a disconnect or a failed connect, opens one socket, and pauses and resumes around the page's own logout.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createSessionWatch } from "../vue/sessionWatch.mjs";

export default async function () {
    const calls = [];
    const socket = Object.assign(new EventEmitter(), { connect: () => calls.push("connect"), disconnect: () => calls.push("disconnect") });
    let left = 0;
    const watch = createSessionWatch({
        open: () => {
            calls.push("open");
            return socket;
        },
        leave: () => ++left,
    });

    // A page that never started its watch (an application page, which has its own socket) logs out through the same helper.
    watch.pause();
    watch.resume();
    assert.deepEqual(calls, [], "pause and resume open nothing");

    watch.start();
    watch.start();
    assert.deepEqual(calls, ["open"], "one socket per page");

    for (const reason of ["transport close", "ping timeout", "io server disconnect"]) socket.emit("disconnect", reason);
    socket.emit("connect_error", new Error("selftest"));
    assert.equal(left, 0, "a network loss or a restart keeps the page");

    watch.pause();
    watch.resume();
    assert.deepEqual(calls, ["open", "disconnect", "connect"], "the same socket comes back after a failed logout");

    socket.emit("session-ended");
    assert.equal(left, 1, "the signal leaves the page");
}
