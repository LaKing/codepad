// @DOC How a leaving server closes its sockets: a browser page gets Socket.IO's DISCONNECT, every other client only loses its transport.
//
// Mechanism: `socket.disconnect()` sends a DISCONNECT packet, which tells the client that the server ended the connection on
// purpose. Closing the transport sends none, so the client sees an ordinary connection loss and comes back by itself.
// Decision: a page keeps the DISCONNECT. It does not reconnect then, and the reload that the user makes brings the new build.
// Decision: a plain Socket.IO client (`sidHook: false`, include/socketAdmission.mjs) must not get it. The Fox app reads a
// DISCONNECT as a rejected device and erases its setup, so every restart would ask for a new QR code. A socket that is
// still authenticating is treated the same way, because nobody knows yet what it is. `socket.data.page` is set in
// hooks@servers/socketio.init.mjs after the authentication.
export function closeForShutdown(io) {
    for (const socket of [...io.sockets.sockets.values()]) if (socket.data.page !== true) socket.conn.close(true);
    io.disconnectSockets(true);
}
