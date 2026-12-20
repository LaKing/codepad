// @DOC Fastify route hook implementing HTTP Basic Authentication
// Intercepts all requests, checks session first, then tries IP auth, finally prompts for Basic Auth
// On successful auth, stores username in session for subsequent requests; every attempt that presents a
// credential (or is admitted by IP) is recorded through run/logLogin — never the password itself.
export const index = 999;

export default async function ({ fastify }) {
    const authenticate = this.authenticate;

    fastify.addHook("onRequest", async (req, reply) => {
        // Local shells skip basicauth — MCP's own validateRequest handles local access.
        // Test the PEER, never req.ip. req.ip is the RESOLVED CLIENT: now that trustProxy names the
        // container's gateway (haproxy is on the host, not on loopback), a forwarded request whose
        // X-Forwarded-For ends in 127.0.0.1 would resolve to loopback and skip authentication
        // entirely. haproxy always appends the real client to the right of any client-sent header,
        // so that cannot happen through it — but the bypass must not depend on one proxy option
        // staying correct. The peer answers the question this check actually asks: did this
        // connection originate on this machine?
        const peer = req.socket?.remoteAddress;
        if (peer === "127.0.0.1" || peer === "::1" || peer === "::ffff:127.0.0.1") return;

        // An established session is continuation, not a login attempt: nothing to record.
        if (req.session && req.session.username) return;

        const ip = typeof req.ip === "string" ? req.ip : null;

        // try to authenticate - by ip?
        {
            const o = await authenticate({ req, reply });
            if (o.username) {
                Object.assign(req.session, { username: o.username });
                await req.session.save();
                await this.run.logLogin({ outcome: "success", username: o.username, source: o.source || "ip", ip, surface: "http" });
                return;
            }
        }

        // The bare challenge is what every browser's first request receives; it is not an attempt.
        const authHeader = req.headers.authorization;
        if (!authHeader) return reply.code(401).header("WWW-Authenticate", 'Basic realm="Codepad"').send({ error: "Authentication required" });

        // First-colon split (RFC 7617): a password may contain colons; the old split(":") truncated it.
        const parsed = this.fun.credentials.parseBasicAuthorization(authHeader);
        if (!parsed) {
            await this.run.logLogin({ outcome: "failure", username: null, reason: "malformed-header", ip, surface: "http" });
            return reply.code(400).send({ error: "Invalid authorization header format" });
        }

        const { username, password } = parsed;
        const o = await authenticate({ username, password, req, reply });

        // Bind the session identity to the CLAIMED username — never let an auth hook substitute a
        // different identity than the one submitted with the password. (audit 2026-07-02 #012)
        if (o.username && o.username === username) {
            Object.assign(req.session, { username: o.username });
            await req.session.save();
            await this.run.logLogin({ outcome: "success", username, source: o.source || "unknown", ip, surface: "http" });
            return;
        }
        await this.run.logLogin({ outcome: "failure", username, reason: o.username ? "identity-mismatch" : o.reason || "bad-credentials", ip, surface: "http" });
        return reply.code(401).header("WWW-Authenticate", 'Basic realm="Codepad"').send({ error: "Authentication required" });
    });

}
