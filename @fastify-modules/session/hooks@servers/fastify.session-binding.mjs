// @DOC Pre-handler: every request whose session carries an identity is checked against the session-binding provider; a refused session is cleared (run@servers/refuseSession) and the request goes on unauthenticated.
// Index 120: after the session plugin (100/110) and CSRF (115), so request.session is loaded; before requireUser
// (unindexed, >= 1000) and every route, which then see a signed-out session. Assets are checked too: a refused
// session must not fetch anything.
export const index = 120;

// Exported for the selftests, which drive this exact function with request doubles.
export function sessionBindingGate(context) {
    return async function (request, reply) {
        const user_id = request.session?.user_id;
        if (!user_id) return;
        let holds;
        try {
            holds = await context.verifySessionBinding(request.session);
        } catch (error) {
            // A store fault is not a refusal: answering 503 keeps the session for the next request instead of logging everyone out.
            đ(error, "session binding check failed");
            return reply.code(503).send("Authentication temporarily unavailable");
        }
        if (holds) return;
        context.ntc.call({ document: String(user_id) }, "session refused: its account generation no longer holds — cleared, request continues unauthenticated");
        await context.run.refuseSession(request);
    };
}

export default async function ({ fastify }) {
    fastify.addHook("preHandler", sessionBindingGate(this));
}
