// @DOC Shutdown admission phase: refuse new socket.io handshakes (existing sockets keep working through the drain phase).
export default function shutdownAdmissionSocketio() {
    const io = ß.io;
    if (!io?.engine) return;
    io.engine.opts.allowRequest = (req, callback) => callback("server is shutting down", false);
}
