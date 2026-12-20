// @DOC Session management with secret from config loader
import { randomBytes } from "node:crypto";

export default async function () {
    const secret = this.config?.sessionSecret?.secret;
    if (!secret) this.notice("Session secret not configured — using ephemeral secret (sessions will not persist across restarts)");
    // Login continuity needs the database, so it lives in @login-modules/login-continuity, which pushes its
    // { reason, end } provider into this holder at boot step 2000 (run@servers/registerLoginContinuity). The
    // holder is mutated, never reassigned, and read at call time. Without a provider no marker can exist, so
    // "no_session" is the exact answer, and this module names no database factory.
    const loginContinuity = { provider: null };
    // Session binding: the account store that issues identities pushes its { verify(session) } provider
    // here before fastify listens (run@servers/registerSessionBinding). Without one no store issues generations,
    // so there is nothing to bind and every session passes; this module never learns what verify reads.
    const sessionBinding = { provider: null };
    // Application-domain handoff tickets (@login-modules/login-domains) live in the session database, which this module
    // does not name: login-continuity pushes its { issue, redeem } store here at boot step 2000
    // (run@servers/registerHandoffTickets), as it does for the continuity provider.
    const handoffTickets = { provider: null };
    // This thread's session store (connect-mongo, the store @fastify/session loads sessions from), set by
    // hooks@servers/fastify.mongodb-session.mjs while fastify registers; stays null with any other store.
    const sessionStore = { store: null };
    const ticketStore = () => {
        if (handoffTickets.provider === null) throw new Error("session: no handoff ticket store is registered");
        return handoffTickets.provider;
    };
    return {
        secret: secret || randomBytes(32).toString("hex"),
        loginContinuity,
        sessionBinding,
        handoffTickets,
        sessionStore,
        // The stored session `sid` names, as the session plugin would load it (the store's own expiry filter and
        // deserialisation), or null: unknown, expired, a store error, or no Mongo store on this thread.
        storedSession: (sid) =>
            new Promise((resolve) => {
                if (sessionStore.store === null || typeof sid !== "string" || !sid) return resolve(null);
                sessionStore.store.get(sid, (err, session) => resolve(err ? null : session || null));
            }),
        // A one-time ticket { _id, expires: Date, ...fields }; redeemHandoffTicket(match) removes and returns the one
        // unexpired ticket matching every field of `match` atomically, or null. The provider adds the expiry filter.
        issueHandoffTicket: (doc) => ticketStore().issue(doc),
        redeemHandoffTicket: (match) => ticketStore().redeem(match),
        // /session.json, requireUser and the login page reach the reason through here (this.ingress(ß.module.session)).
        continuityReason: async (request) => (loginContinuity.provider === null ? "no_session" : await loginContinuity.provider.reason(request)),
        // true when the session carries no identity or still holds its authority; a provider fault throws (callers fail closed without destroying).
        verifySessionBinding: async (session) => {
            if (!session?.user_id || sessionBinding.provider === null) return true;
            return (await sessionBinding.provider.verify(session)) === true;
        },
    };
}
