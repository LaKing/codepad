// @DOC Connection handler: runs the socket (auth) hook, attaches the decrypted session to socket.data, then fires the sid/connection/disconnect hooks

import { readHttpSession, updateHttpSession, logoutHttpSession } from "../include/http-session.mjs";
import { socketSessionBinding, checkRefusedSocket } from "../include/socketSessionBinding.mjs";
import { clientAuthentication, runsSidHook } from "../include/socketAdmission.mjs";

// SECURITY: the client IP feeds the socket auth hook, where ip-login matches it against a user's
// `.ip` file. `X-Forwarded-For` is attacker-controlled, and this previously took `xff.split(",")[0]`
// unconditionally — so any client that could reach the port (the servers role binds 0.0.0.0) could
// name itself any address and authenticate as an IP-authorized user.
//
// Resolution is delegated to the fastify module's `clientIp`, which uses the same
// `@fastify/proxy-addr` machinery and the same `trustProxy` configuration Fastify itself uses for
// `request.ip`. That is what makes the HTTP and WebSocket surfaces agree BY CONSTRUCTION rather than
// by two implementations happening to match: `trustProxy` accepts booleans, hop counts, CIDRs, named
// ranges and predicates, and a re-implementation diverges on all of them.

export default async function ({ fastify, io }) {
    const clientIp = this.ingress(ß.module.fastify).fun.clientIp;

    io.on("connection", async (socket) => {
        // Pin verified identity before the first await: logout can revoke a handshake in flight.
        const signed = fastify.parseCookie(socket.handshake.headers.cookie || "")[ß.SESSION_COOKIE_NAME];
        if (signed) {
            const identity = fastify.unsignCookie(signed);
            if (identity.valid) socket.data.httpSessionId = identity.value;
        }
        const ip = clientIp({
            headers: socket.handshake.headers,
            remoteAddress: socket.handshake.address,
        });

        const sid = socket.id;
        // The session binding (session module) of the session this socket presents: checked whatever admission decides.
        const binding = socketSessionBinding({
            fastify,
            socket,
            signedId: signed,
            httpSessionId: socket.data.httpSessionId,
            verify: this.verifySessionBinding,
            revoke: this.revokeSession,
            notice: (user_id) => this.ntc.call({ document: String(user_id) }, "socket session refused: its account generation no longer holds — session revoked"),
        });
        // @DOC The socket hook, serves as authenticator for clients, hook needs to return { by:true }
        const authentication = await this.hooks.socket({ fastify, socket, sid, ip });
        if (!socket.connected) return;
        socket.emit("authentication", clientAuthentication(authentication));

        if (!Object.values(authentication).includes(true)) {
            try {
                await checkRefusedSocket({ fastify, signedId: signed, getPlainSession: this.getPlainSession, binding });
            } catch (error) {
                đ(error, "refused socket: presented session not checked");
            }
            socket.disconnect(true);
            return this.log("Unauthenticated Socket dropped. " + sid, authentication);
        }

        const cookie = socket.handshake.headers.cookie;

        if (cookie) {
            let sessionId = fastify.parseCookie(cookie)[ß.SESSION_COOKIE_NAME];
            if (sessionId) {
                let cachedSession = null;
                socket.data.getSession = async () => {
                    if (cachedSession) return cachedSession;
                    cachedSession = this.getPlainSession(await readHttpSession(fastify, sessionId));
                    return cachedSession;
                };
                socket.data.logoutSession = () => logoutHttpSession(fastify, sessionId, socket, this.logoutSession);
                socket.data.touchSession = () => updateHttpSession(fastify, sessionId, socket, (session) => session.touch());
                // The explicit-choice writer (channelio setLang): an anonymous session marks it so login writes it to the user.
                socket.data.setSessionLanguage = (lang) =>
                    updateHttpSession(fastify, sessionId, socket, (session) => {
                        session.lang = lang;
                        if (!session.user_id) session.langChosen = true;
                    });
                let session;
                try {
                    session = await socket.data.getSession();
                } catch (error) {
                    socket.disconnect(true);
                    this.err("Session decryption failed", error.message);
                    return;
                }
                if (!socket.connected) return;
                const httpSessionId = socket.data.httpSessionId;
                // A session whose identity no longer holds never reaches socket.data: refused before the sid hooks
                // (identity stripped, stored session revoked on every thread, socket disconnected; a fault only disconnects).
                if (!(await binding.check(session)) || !socket.connected) return;
                Object.assign(socket.data, session);
                socket.data.httpSessionId = httpSessionId;
                // ...and every later inbound event re-checks it, so a deletion mid-connection takes effect on the next packet.
                if (socket.data.user_id) {
                    const user_id = socket.data.user_id;
                    this.installSessionBindingGate(socket, { verify: this.verifySessionBinding, refuse: () => binding.refuse(user_id), fault: binding.fault });
                }
            }
        }

        // @DOC the sid hook is for initializing authenticated sockets; an authenticator admitting a plain Socket.IO
        // client (no channelio, no handler loading) answers `sidHook: false` to skip it (include/socketAdmission.mjs)
        // A browser page, for the shutdown (include/closeForShutdown.mjs). Set after the session was merged into socket.data.
        socket.data.page = runsSidHook(authentication);
        if (socket.data.page) await ß.hooks.sid({ sid });
        await ß.hooks.connection({ sid });

        socket.emit("init-complete", { builds: this.indexBuilds() });

        // cleanup
        socket.on("disconnect", async (reason) => {
            await ß.hooks.disconnect({ sid });
            ß.sid(sid);
        });
    });
}
