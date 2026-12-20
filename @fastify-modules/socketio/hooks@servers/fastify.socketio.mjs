// @DOC Initializes socket.io server with CORS for Fastify
import { Server as SocketIOServer } from "socket.io";

export const index = 200;

export default async function ({ fastify }) {
    // Honor roles.servers.socket === false (e.g. landingpage): the thread
    // serves no socket.io endpoint at all — ß.io stays the no-op placeholder.
    if (ß.thread().roles?.servers?.socket === false) {
        this.msg("socket.io disabled for this thread (roles.servers.socket: false)");
        return;
    }

    const io = new SocketIOServer(fastify.server, {
        maxHttpBufferSize: 50 * 1024 * 1024, // 50 MB — default 1 MB causes 413 on polling transport
        cors: {
            // Same allowlist as the HTTP CORS hook (ß.fun.fastify.corsOrigins) so the two
            // surfaces never diverge — apex + servers subdomains × portless/:port/:9000.
            origin: this.ingress(ß.module.fastify).fun.corsOrigins(),
            methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
            credentials: true,
        },
    });

    ß.io = io;

    this.hooks.socketio({ fastify, io });
}
