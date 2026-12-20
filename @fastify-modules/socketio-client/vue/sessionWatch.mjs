// @DOC The page side of the session watch: leaves the page when the server reports that its session has ended, and only then.

// `open` returns a socket.io client socket of the watch namespace, `leave` takes the page away. Both come in, so the
// selftest drives this exact code; pageSessionWatch.mjs wires the page's own.
export function createSessionWatch({ open, leave }) {
    let socket = null;
    return {
        start() {
            if (socket) return;
            socket = open();
            // The only listener. socket.io reconnects by itself after a transport loss or a failed connect. It does not after
            // "io server disconnect", but the server cuts a watch that way only right after the signal.
            socket.on("session-ended", leave);
        },
        // Around the page's own POST /logout: the revocation answers the watch before the request, and leaving then would abort it.
        pause() {
            socket?.disconnect();
        },
        resume() {
            socket?.connect();
        },
    };
}
