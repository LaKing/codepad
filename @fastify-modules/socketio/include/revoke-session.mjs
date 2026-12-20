// @DOC Revoke connected and initializing sockets by server-verified HTTP session identity, and tell each page that its session has ended.

// The signal is the page's only proof of a logout (socketio-client): a bare disconnect also means a restart or a refused admission.
// Mechanism: engine.io closes a transport only after its write buffer drains, so the event arrives before the cut without a wait.
export function endSessionSocket(socket) {
    socket.emit("session-ended");
    socket.disconnect(true);
}

// Synchronous by contract: no await may stand between the stripped authority and the cut.
export function revokeSessionSockets(sockets, sessionId) {
    if (typeof sessionId !== "string" || !sessionId) return;
    for (const socket of sockets) {
        if (socket.data?.httpSessionId !== sessionId) continue;
        for (const key of Object.keys(socket.data)) delete socket.data[key];
        socket.data.permissions = {};
        socket.data.groups = [];
        endSessionSocket(socket);
    }
}
