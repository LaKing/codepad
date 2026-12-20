// @DOC Route-handler guard: an async handler that started a reply cannot make Fastify send a second response.
//
// Mechanism (Fastify 5, lib/wrap-thenable.js): when an async handler resolves undefined while
// reply.sent and raw.headersSent are still false, Fastify calls reply.send(undefined) itself.
// reply.sent turns true only when the response has ENDED, so a handler that called reply.send()
// and did not return the reply is answered a second time whenever its first send is still
// waiting in an async onSend hook (@fastify/session saves the session there for every
// cookie-bearing request). The two onSend chains race and the loser's writeHead throws
// ERR_HTTP_HEADERS_SENT from a promise continuation: an unhandled rejection, exit 110.
//
// The guard wraps every route handler in onRoute, so it must be installed before the first
// route exists (module@servers.mjs, right after construction); child plugin contexts inherit it.
// "A send started" is recorded by shadowing reply.send on this request's Reply object only:
// Fastify exposes no such state, and an onSend flag would miss the windows before onSend
// (async preSerialization, the onError chain). redirect, sendFile and code().send all call
// this.send. A handler that never sent keeps its result untouched, so Fastify's own empty
// response for a bare undefined is unchanged.
//
// Protection never depends on what the handler did with the reply: once a send started, the
// handler's result is replaced by settle(), which hands the reply back while the response is still
// pending (Reply is a thenable, so the returned promise waits for the response to finish and then
// resolves undefined, leaving Fastify nothing to send) and is undefined once it has ended.
//
// Only the notice needs to know more. A correct `return reply` / `await reply` also resolves
// undefined, so the value cannot tell it apart; it does call reply.then, shadowed on the same object,
// and it resolves only after the response has ended. A handler is noticed when it never handed the
// reply back, or when it resolved while the response was still pending (an unawaited reply.then).
const GUARDED = Symbol("boilerplate-handler-guard");

export function installHandlerGuard(fastify, { notice, failure }) {
    fastify.addHook("onRoute", (routeOptions) => {
        const handler = routeOptions.handler;
        // Fastify derives the HEAD route from the GET options, which may already carry the wrapper.
        if (typeof handler !== "function" || handler[GUARDED]) return;
        let reported = false;

        function guardedHandler(request, reply) {
            let started = false;
            let returned = false;
            let replyRejection;
            const { send, then } = reply;
            reply.send = function (...args) {
                started = true;
                return send.apply(this, args);
            };
            reply.then = function (fulfilled, rejected) {
                returned = true;
                const onRejected = (error) => {
                    replyRejection = error;
                    if (typeof rejected === "function") return rejected(error);
                };
                return then.call(this, fulfilled, onRejected);
            };
            const settle = () => (reply.sent ? undefined : reply);
            const result = handler.call(this, request, reply);
            if (typeof result?.then !== "function") return result;
            return result.then(
                (value) => {
                    if (!started || value === reply) return value;
                    // Once per route: the line names a defect to fix, not traffic. The route URL is
                    // the registered pattern, so no query string can reach the log.
                    if (!reported && (!returned || !reply.sent)) {
                        reported = true;
                        const route = request.method + " " + request.routeOptions.url;
                        notice("route " + route + ": the async handler sent a reply without returning it; the guard returned it — write `return reply…` (module.md Pitfalls)");
                    }
                    return settle();
                },
                (error) => {
                    // The reply's own rejection (an aborted response) keeps Fastify's own path, as for
                    // any handler that returned the reply. Any other throw after a send would reach the
                    // error handler while reply.sent is still false, and its 500 would be the second
                    // response.
                    if (!started || (error !== undefined && error === replyRejection)) throw error;
                    failure(error, { method: request.method, route: request.routeOptions.url });
                    return settle();
                },
            );
        }

        guardedHandler[GUARDED] = true;
        routeOptions.handler = guardedHandler;
    });
}
