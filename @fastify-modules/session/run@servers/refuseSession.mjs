// @DOC Clear an HTTP session whose authority was refused (hooks@servers/fastify.session-binding): the request continues with an empty session under a fresh id, the old stored entry is destroyed, its login-continuity markers end and every thread revokes its sockets.
/* global ß, đ */
// Decision: regenerate first, then destroy the old id through the store. revokeSession's session.destroy() would
// leave request.session null, and the gates after this one (requireUser, the routes) read request.session.
// Pitfall: if regenerate throws, the identity is deleted in place instead and the cleanup below still runs on the old id
// (the plugin may store the cleared session again under it, anonymous); the request is unauthenticated either way.
const IDENTITY = ["user_id", "user_name", "user_gen", "permissions", "groups", "_permissionsVersion"];

export default async function refuseSession(request) {
    const sessionId = request.session?.sessionId;
    try {
        await request.session.regenerate();
    } catch (error) {
        đ(error, "session refusal: regenerate failed — identity cleared in place");
        for (const key of IDENTITY) delete request.session[key];
        request.session.permissions = {};
        request.session.groups = [];
    }
    if (typeof sessionId !== "string" || !sessionId) return;
    const store = request.sessionStore;
    if (typeof store?.destroy === "function") {
        try {
            await new Promise((resolve, reject) => store.destroy(sessionId, (error) => (error ? reject(error) : resolve())));
        } catch (error) {
            đ(error, "session refusal: stored session not destroyed");
        }
    }
    const provider = this.loginContinuity.provider;
    if (provider !== null) {
        try { await provider.end(sessionId); }
        catch (error) { this.err("login-continuity cleanup failed"); đ(error); }
    }
    await ß.emit("session:destroyed", { sessionId });
}
