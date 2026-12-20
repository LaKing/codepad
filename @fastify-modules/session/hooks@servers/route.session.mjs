// @DOC Session data route — explicit authenticated/unauthenticated state
//
// Returns 200 with { authenticated: true, ... } when session.user_id is set,
// 401 with { authenticated: false, reason } otherwise. The previous shape
// returned 200 with undefined fields, which made every consumer have to
// decide what "missing user_id" meant — and the typical answer was "silently
// route back to /login", which hid every auth failure.
//
// `reason` is a short opaque string (no user_id, no sids, no diagnostics).
// Detailed continuity info is logged server-side only.
export default async function ({ fastify }) {
    // continuityReason is on our own module context (returned by module@servers) — no ../include/ climb.
    const { continuityReason } = this;
    fastify.get("/session.json", async (request, reply) => {
        const session = request.session;
        if (session?.user_id) {
            const { user_id, user_name, permissions, groups, lang } = session;
            return reply.send({ authenticated: true, user_id, user_name, permissions, groups, lang });
        }
        const reason = await continuityReason(request);
        return reply.code(401).send({ authenticated: false, reason });
    });
}
