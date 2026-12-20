// @DOC Double-submit cookie CSRF protection for multi-domain (sameSite: "none") deployments
import crypto from "node:crypto";
import { sessionCookieDomain } from "../include/applicationDomains.mjs";

export const index = 115; // after session setup (110)

export default async function ({ fastify }) {
    const sameSite = this.config?.cookiePolicy?.sameSite || "lax";
    if (sameSite !== "none") return;

    // Instance-tagged: cookies ignore the port, so two instances on one hostname
    // would otherwise share this one. Empty tag at the default public port ⇒
    // byte-identical to "bp-csrf" at a single-instance deployment.
    const COOKIE_NAME = "bp-csrf" + (ß.INSTANCE_TAG || "");
    const HEADER_NAME = "x-csrf-token";
    const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

    fastify.addHook("onRequest", async (request, reply) => {
        // Set CSRF cookie on every response so the client can read it
        if (!request.cookies?.[COOKIE_NAME]) {
            const token = crypto.randomBytes(32).toString("hex");
            reply.setCookie(COOKIE_NAME, token, {
                path: "/",
                // The session cookie's scope: host-only on an application domain, where `.${ß.HOSTNAME}` is refused.
                domain: sessionCookieDomain(request.headers["boilerplate-host"] || request.headers.host) || undefined,
                secure: true,
                httpOnly: false, // client JS must read this to send it back as a header
                sameSite: "none",
            });
        }

        // Only validate state-changing methods
        if (SAFE_METHODS.has(request.method)) return;

        // Bearer-authenticated requests (OAuth/MCP) use token auth, not cookies
        if (request.headers.authorization?.startsWith("Bearer ")) return;

        const cookieToken = request.cookies?.[COOKIE_NAME];
        const headerToken = request.headers[HEADER_NAME];

        const validTokens = typeof cookieToken === "string" && typeof headerToken === "string"
            && /^[a-f0-9]{64}$/.test(cookieToken) && /^[a-f0-9]{64}$/.test(headerToken)
            && crypto.timingSafeEqual(Buffer.from(cookieToken), Buffer.from(headerToken));
        if (!validTokens) {
            return reply.code(403).send({ error: "CSRF token validation failed" });
        }
    });

    this.msg("CSRF double-submit cookie protection enabled (sameSite: none)");
}
