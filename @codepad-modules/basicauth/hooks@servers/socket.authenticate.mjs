// @DOC Socket.IO connection hook - validates session or IP-based auth before allowing socket connection; records IP admissions and refused connections through run/logLogin
export default async function ({ fastify, socket, sid, ip }) {
    const clientIp = typeof ip === "string" ? ip : null;
    const record = (entry) => this.run.logLogin({ ...entry, ip: clientIp, surface: "socket" });
    let sessionPresented = false;
    try {
        // Try session-based auth first. A socket carrying a valid session is continuation of an
        // HTTP login, not a login attempt of its own, so it is admitted without a record.
        const cookie = socket.handshake.headers.cookie;
        if (cookie && fastify.parseCookie && fastify.decryptSession) {
            // ß.SESSION_COOKIE_NAME, never ß.STARTER: the session cookie is
            // instance-tagged (ß.STARTER + ß.INSTANCE_TAG), and the two are only
            // the same string on an instance that declares no INSTANCE. Reading
            // the bare name here meant a NAMED instance authenticated over HTTP
            // (fastify-session sets and reads the tagged cookie consistently) and
            // then dropped every socket: this lookup missed, IP auth was the only
            // fallback left, and the connection was refused as unauthenticated.
            // Invisible on an untagged instance, which is why it survived.
            // socketio.init.mjs reads the same constant — they must not diverge.
            const sessionId = fastify.parseCookie(cookie)[ß.SESSION_COOKIE_NAME];
            if (sessionId) {
                sessionPresented = true;
                const req = {};
                const hasSession = await new Promise((resolve) => {
                    fastify.decryptSession(sessionId, req, () => {
                        resolve(req.session && req.session.username);
                    });
                });
                if (hasSession) return { basicauth: true };
            }
        }

        // Fall back to IP-based auth (same mechanism as HTTP route)
        const fakeReq = { headers: socket.handshake.headers, ip };
        const result = await this.authenticate({ req: fakeReq });
        if (result && result.username) {
            await record({ outcome: "success", username: result.username, source: result.source || "ip" });
            return { basicauth: true };
        }

        // Both session recovery and IP authentication failed: a completed, refused attempt. No identity
        // was claimed on this surface, so the record identifies it by ip, reason and time.
        await record({ outcome: "failure", username: null, reason: sessionPresented ? "session-invalid" : "no-session" });
        return {};
    } catch (e) {
        đ(e);
        await record({ outcome: "failure", username: null, reason: "error" });
        return {};
    }
}
