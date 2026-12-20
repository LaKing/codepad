// @DOC Shared explicit logout for HTTP and verified sockets: fire logout hooks, then revoke the session everywhere.
/* global ß, đ */
export default async function (session) {
    if (!session?.sessionId) return false;
    const user_id = session.user_id;
    // @hook-optional(onLogout) applications without session logout listeners register no handler
    try { if (user_id) await ß.context.runAsSystem(() => ß.hooks.onLogout({user_id})); }
    catch (error) { this.err("onLogout hook failed"); đ(error); }
    await this.run.revokeSession(session);
    return true;
}
