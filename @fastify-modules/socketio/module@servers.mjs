// @DOC Socket.io module initializes handlers and cross-thread session revocation.
import { revokeSessionSockets } from "./include/revoke-session.mjs";
import { SESSION_WATCH } from "./include/sessionWatch.mjs";
import { installSessionBindingGate } from "./include/sessionBindingGate.mjs";

export default async function () {
    this.impose(ß.translator);
    this.impose(ß.translate);
    const session = this.ingress(ß.module.session);
    const getPlainSession = this.impose(session.fun.getPlainSession);
    // WS CORS shares the HTTP CORS allowlist (fastify.socketio.mjs uses ß.fun.fastify.corsOrigins).
    this.impose(this.ingress(ß.module.fastify).fun.corsOrigins);
    await this.run.handlers.init();
    const index = this.ingress(ß.module.index).store.index;
    this.impose(index.onBuild)((builds) => ß.io.emit("frontend-builds", builds));
    // ß.io is a placeholder without namespaces on a thread that serves no socket.io.
    ß.on("session:destroyed", ({ sessionId }) => {
        for (const namespace of [ß.io?.sockets, ß.io?.of?.(SESSION_WATCH)]) revokeSessionSockets(namespace?.sockets?.values() || [], sessionId);
    });

    return {
        getPlainSession,
        indexBuilds: this.impose(index.builds),
        logoutSession: this.impose(session.run.logoutSession),
        // The session binding at connect and per packet (hooks@servers/socketio.init.mjs): the session module's
        // verdict, and its revocation for a refused session. The gate is published for the selftests.
        verifySessionBinding: this.impose(session.verifySessionBinding),
        revokeSession: this.impose(session.run.revokeSession),
        installSessionBindingGate,
    };
}
