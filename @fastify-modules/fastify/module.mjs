// @DOC Fastify module (all threads): publishes the URL of the HTTP shutdown helpers (include/shutdown.mjs) on the module context
// module@servers.mjs runs on servers threads only; tester@dev selftest@worker/shutdown-child, on the worker, hands this URL
// to a child process with no ß that drives stopAdmission/drainConnections on a plain HTTP server.
export default async function () {
    return {
        shutdownURL: new URL("./include/shutdown.mjs", import.meta.url).href,
    };
}
