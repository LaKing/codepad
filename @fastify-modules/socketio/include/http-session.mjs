// @DOC Adapt fastify decryptSession's request mutation and callback-only error contract.
export function readHttpSession(fastify, signedId) {
    return new Promise((resolve, reject) => {
        const request = {};
        fastify.decryptSession(signedId, request, error => error ? reject(error) : resolve(request.session));
    });
}
export async function updateHttpSession(fastify, signedId, socket, update) {
    const session = await readHttpSession(fastify, signedId);
    if (!session?.user_id || !socket.data.user_id || String(session.user_id) !== String(socket.data.user_id) || !socket.connected) return false;
    update(session);
    return new Promise(resolve => session.save(error => resolve(!error)));
}

export async function logoutHttpSession(fastify, signedId, socket, logout) {
    const session = await readHttpSession(fastify, signedId);
    if (!socket.connected || !session?.user_id || !socket.data.user_id
        || String(session.user_id) !== String(socket.data.user_id)
        || session.sessionId !== socket.data.httpSessionId) return false;
    return await logout(session);
}

// Revoke the stored session a refused socket presented, only while it is still the one the handshake pinned
// (httpSessionId): a store miss makes decryptSession mint a fresh session, which must not be revoked instead.
export async function revokeHttpSession(fastify, signedId, httpSessionId, revoke) {
    const session = await readHttpSession(fastify, signedId);
    if (!session?.sessionId || session.sessionId !== httpSessionId) return false;
    await revoke(session);
    return true;
}
