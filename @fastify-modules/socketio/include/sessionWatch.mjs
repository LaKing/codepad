// @DOC The session watch: a socket.io namespace for pages without an application socket; it carries no identity and no handlers, and only reports that the page's HTTP session has ended.
import { readHttpSession } from "./http-session.mjs";
import { endSessionSocket } from "./revoke-session.mjs";

// A namespace of its own: main-namespace sockets pass the socket hook and count as signed-in clients (listings, permission sweeps).
export const SESSION_WATCH = "/session-watch";

// The connection handler of the namespace. The pinned session id is the only thing it stores in socket.data.
export function sessionWatch({ fastify, cookieName, fault }) {
    return async (socket) => {
        const signed = fastify.parseCookie(socket.handshake.headers.cookie || "")[cookieName];
        const identity = signed ? fastify.unsignCookie(signed) : null;
        if (!identity?.valid) return endSessionSocket(socket);
        // Pinned before the first await, so a revocation during the read below finds this socket.
        socket.data.httpSessionId = identity.value;
        let session;
        try {
            session = await readHttpSession(fastify, signed);
        } catch (error) {
            // A store fault proves nothing about the session: the watch stays open.
            return fault(error);
        }
        if (!socket.connected) return;
        // A reconnect after a missed revocation: the store answers a miss with a fresh session, and a reload in another tab
        // may have put an anonymous session in the shared cookie. Both mean signed out.
        if (session?.sessionId !== identity.value || !session.user_id) endSessionSocket(socket);
    };
}
