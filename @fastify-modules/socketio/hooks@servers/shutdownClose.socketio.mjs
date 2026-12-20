// @DOC Shutdown close phase: close every socket.io client (include/closeForShutdown.mjs: a page sees a server-initiated disconnect, a device app a connection loss) and the engine.
import { closeForShutdown } from "../include/closeForShutdown.mjs";
export default function shutdownCloseSocketio() {
    const io = ß.io;
    if (!io) return;
    try {
        closeForShutdown(io);
    } catch {
        /* engine already gone */
    }
    try {
        io.engine?.close?.();
    } catch {
        /* idem */
    }
}
