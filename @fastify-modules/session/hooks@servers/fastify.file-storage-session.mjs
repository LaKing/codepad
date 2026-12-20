// @DOC In-process session storage for threads that run without MongoDB
// NOT stateless and NOT sodium-encrypted, despite the store name: `crypto` is an
// @mgcrea/fastify-session option and @fastify/session's ensureDefaults() allowlists a fixed key
// set that does not include it, so the option was silently dropped (grep `crypto` in
// @fastify/session/lib — it appears only as node:crypto). With no `store` passed, sessions live
// in @fastify/session's default in-process Map (lib/store.js): no TTL, no eviction, not shared
// with the other servers threads, and gone on restart. Making it genuinely stateless means
// switching this hook to @mgcrea/fastify-session (already present under node_modules/@mgcrea as a
// transitive dep) — a different plugin API, so a deliberate migration, not a one-line swap.
import fastifyCookie from "@fastify/cookie";
import fastifySession from "@fastify/session";
export const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

export const index = 100;

export default async function ({ fastify }) {
    if (ß.USE_SESSION_STORE !== "fastify-session-sodium-crypto") return;

    const secret = this.secret;

    this.ntc("Using fastify-session-sodium-crypto");

    await fastify.register(fastifyCookie, { secret });
    fastify.register(fastifySession, sessionOptions({ secret, cookiePolicy: this.config?.cookiePolicy }));
}

// Exported pure so the selftest can assert the two settings that regressed here without booting a
// server: the millisecond lifetime, and the pair below that a reviewer cannot check locally.
export function sessionOptions({ secret, cookiePolicy }) {
    // Same source of truth as the Mongo backend. The CSRF hook (fastify.csrf-protection, index
    // 115) arms double-submit only when cookiePolicy.sameSite is "none", so hardcoding "none"
    // here while the config said "lax" shipped cross-site-permissive session cookies with the
    // matching CSRF defence disarmed — the two must read the same value or they cannot agree.
    const sameSite = cookiePolicy?.sameSite || "lax";

    return {
        cookieName: ß.SESSION_COOKIE_NAME, // instance-tagged — see ß.SESSION_COOKIE_NAME
        secret,
        proxy: true,
        // @fastify/session defaults this to TRUE. With the unbounded in-process store described
        // above, every cookieless request (crawler, health check, curl, MCP probe) then minted a
        // Map entry that nothing ever evicts. Same reasoning as the Mongo backend (issue #056):
        // login writes user_id, so isModified() keeps real sessions persisted.
        saveUninitialized: false,
        // @fastify/session interprets maxAge as milliseconds.
        cookie: { maxAge: SESSION_TTL_MS, secure: true, path: "/", httpOnly: true, domain: `.${ß.HOSTNAME}`, sameSite },
    };
}
