// @DOC HTTP server shutdown (audit 204): admission stops at once — the listener closes and idle keep-alive connections are dropped, so no new request is accepted while in-flight responses continue; the drain phase waits for those responses up to the remaining time and then closes what is left.
const closing = new WeakMap();

export function stopAdmission(fastify) {
    const server = fastify?.server;
    if (!server || closing.has(server)) return;
    const done = new Promise((resolve) => server.close(() => resolve()));
    done.catch(() => {});
    closing.set(server, done);
    if (typeof server.closeIdleConnections === "function") server.closeIdleConnections();
}

// `remainingMs` is the coordinator's handler budget (it ends before the phase deadline). Resolves with
// { pending } naming what was cut off, for the coordinator's notice line.
export async function drainConnections(fastify, remainingMs) {
    const server = fastify?.server;
    if (!server) return { pending: [] };
    const done = closing.get(server);
    if (!done) return { pending: [] };
    let timer = null;
    const deadline = new Promise((resolve) => { timer = setTimeout(resolve, Math.max(0, remainingMs)); });
    const finished = await Promise.race([done.then(() => true), deadline.then(() => false)]);
    if (timer !== null) clearTimeout(timer);
    if (finished) return { pending: [] };
    if (typeof server.closeAllConnections === "function") server.closeAllConnections();
    return { pending: ["HTTP connection(s) with responses in flight, closed"] };
}
