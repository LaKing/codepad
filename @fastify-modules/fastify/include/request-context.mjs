// @DOC Fresh HTTP authority boundary, restored after body parsing and on error/response paths.
import { AsyncResource } from "node:async_hooks";

// Decision: one request is one invocation frame (ambient-context/include/invocation.mjs), opened explicitly here because the
// onRequest callback returns at once and the request resumes later through the AsyncResource: the resource is created inside
// the frame, so body parsing, every hook and the handler share it. It closes when the response is done — onResponse, or the
// raw response's `close` (a client abort, or a hijacked reply such as MCP's, whose fastify hooks never run). Idempotent.
export function installRequestContext(fastify, context) {
    const resources = new WeakMap();
    const frames = new WeakMap();
    const finish = (request) => {
        context.invocation?.close(frames.get(request));
        frames.delete(request);
    };
    fastify.addHook("onRequest", (request, reply, done) => {
        // Only the server-managed session supplies identity, never headers/body/query.
        const store = {
            transport: "http",
            get user_id() {
                return request.session?.user_id || null;
            },
            get user_name() {
                return request.session?.user_name || null;
            },
            get permissions() {
                return request.session?.user_id ? request.session.permissions || {} : {};
            },
            get groups() {
                return request.session?.user_id ? request.session.groups || [] : [];
            },
            get lang() {
                return request.session?.lang || request.lang;
            },
        };
        const frame = context.invocation?.open(store) ?? null;
        if (frame !== null) {
            frames.set(request, frame);
            reply.raw.once("close", () => finish(request));
        }
        const enter = (fn) => (frame === null ? fn() : context.invocation.enter(frame, fn));
        // A callback hook must not return a promise (Fastify would dispatch twice).
        enter(() => {
            void context
                .run(store, () => {
                    const resource = new AsyncResource("boilerplate-http-request");
                    resources.set(request, resource);
                    resource.runInAsyncScope(done, request.raw);
                })
                .catch(done);
        });
    });

    function resume(request, done, ...args) {
        const resource = resources.get(request);
        if (resource) resource.runInAsyncScope(done, request.raw, ...args);
        else void context.run({}, () => done(...args)).catch(done);
    }

    // IncomingMessage body events can resume in the socket's context, outside onRequest.
    fastify.addHook("preValidation", (request, reply, done) => resume(request, done));
    fastify.addHook("onError", (request, reply, error, done) => resume(request, done));
    fastify.addHook("onSend", (request, reply, payload, done) => resume(request, done, null, payload));
    fastify.addHook("onResponse", (request, reply, done) => {
        resume(request, done);
        finish(request);
        resources.get(request)?.emitDestroy();
        resources.delete(request);
    });

    // The request's entry snapshot of relation rules (ß.context.invocation.prepare, owner decision 2026-11-14 note 3), taken
    // once the effective actor is known. Returned, not installed here: it must be the LAST root preHandler — after the
    // thread-access gate (users permissions hooks@servers.permissions:thread-access/fastify.requireUser), which refreshes
    // the session's permissions and groups and so changes the identity — so module@servers.mjs installs it right after
    // `ß.hooks.fastify`. A route that resolves its actor itself (`/mcp`, refreshAmbientActor) or serves files declares
    // `config: { relationPrepare: false }`.
    return function installRelationPrepare(target = fastify) {
        target.addHook("preHandler", (request, reply, done) => {
            if (request.routeOptions?.config?.relationPrepare === false) return done();
            const prepared = () => {
                Promise.resolve(context.invocation?.prepare?.())
                    .then(() => done())
                    .catch(done);
            };
            const resource = resources.get(request);
            if (resource) resource.runInAsyncScope(prepared, request.raw);
            else done();
        });
    };
}
