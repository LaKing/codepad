// @DOC Detaches an unmounting pane's viewer only on the connection it was attached on.
// The socket wrapper's emit (socketio-client/vue/Client.mjs) waits for a disconnected socket to reconnect
// and then sends under the NEW sid. A detach queued that way removes the replacement pane's viewer once it
// has re-attached under that sid: its output stops and its geometry reports are refused ("Not attached to
// this session"). A detach is never needed after a drop — the server's disconnect handler has already
// removed the old sid from every session — so a pane unmounting on a disconnected socket sends nothing.
// Relies on the wrapper unmounting the app synchronously inside its `disconnect` handler: a pane cannot
// outlive its connection, so a connected socket at unmount is the connection the pane lived on, and the
// wrapper then emits at once instead of deferring.
// Plain JavaScript with no browser import, so selftest@servers/terminal-detach-reconnect.mjs runs this code.
export function detachViewer($socket, socket, sessionId) {
    if (!socket.connected) return false;
    $socket.emit("detach", { sessionId });
    return true;
}
