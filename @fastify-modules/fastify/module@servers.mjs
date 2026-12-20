// @DOC Fastify HTTPS server initialization

import Fastify from "fastify";
import { installRequestContext } from "./include/request-context.mjs";
import { installHandlerGuard } from "./include/handler-guard.mjs";
import { stripUntrustedProxyHeaders } from "./include/proxy-headers.mjs";

export default async function server() {
    const useTls = ß.thread().roles.servers.tls !== false;
    // A hard dependency on every servers thread, also where this thread's role turns TLS off.
    const certificates = this.impose(this.ingress(ß.module.certificates));
    let httpsOptions = {};
    if (useTls) httpsOptions = await certificates.run.ensure.checked();

    const fastify = Fastify({
        ...(useTls ? { https: httpsOptions } : {}),
        //logger: true,
        pluginTimeout: 30000,
        ...this.config?.fastifyOptions,
    });

    const installRelationPrepare = installRequestContext(fastify, ß.context);
    // Before any route exists: the guard wraps handlers as they are registered.
    installHandlerGuard(fastify, { notice: (text) => this.ntc(text), failure: (error, context) => đ(error, context) });

    // The port handed down by the master (core/instance.mjs). A DYNAMIC thread
    // treats it as a hint it may lose to a co-hosted instance between the
    // master's probe and this bind; a FIXED one (roles.servers.tls === false —
    // a plaintext listener whose outside clients address it directly and know
    // the port a priori) never moves, and a clash is its loud
    // EADDRINUSE, exactly as today.
    const port = ß.thread().roles.servers.port;
    const host = ß.thread().roles.servers.host || ß.SERVER_HOST || "0.0.0.0";

    // The proxy's boilerplate-* headers survive only from a loopback peer (include/proxy-headers.mjs).
    fastify.addHook("onRequest", async (request) => stripUntrustedProxyHeaders(request));

    // similar to requestRulesMatch - flag the request to use the default Index.
    // This is for Single Page Applications
    fastify.decorateRequest("useDefaultIndex", null);

    // DEBUG: log when the server sets or changes cookies (especially sessionId)
    if (ß.DEBUG)
        fastify.addHook("onSend", async (request, reply, payload) => {
            const setCookie = reply.getHeader("set-cookie");
            if (setCookie) {
                const cookieHeader = Array.isArray(setCookie) ? setCookie : [setCookie];
                for (const c of cookieHeader) {
                    if (String(c).includes("sessionId=")) this.ntc(`SET-COOKIE ${request.method} ${request.url} ➜ ${c}`);
                }
            }
            return payload;
        });

    /*
  	fastify.addHook("onRequest", async (request, reply) => {
        // Add request logging
        request.log.info(`Incoming ${request.method} ${request.url}`);
    });
    */

    // Error handler is set in setError500 after all plugins are registered

    // call hooks defined in other modules
    const fastify_hooks = this.impose(ß.hooks.fastify);
    const route_hooks = this.impose(ß.hooks.route);

    // step.mark(part) closes a timed part of this step in memory (core/boot-manager.mjs, "Step parts"): the parts land in
    // boot-phases.log with the step's record. Đ below exits before the manager writes, so the catch flushes them first.
    this.bootstep(5000).register(async (step) => {
        const fastifyHooks = await fastify_hooks.timed({ fastify });
        step.mark("fastify-hooks", { hooks: fastifyHooks.timings });
        // AFTER every ß.hooks.fastify hook and before any route: the relation entry snapshot must follow the thread-access
        // preHandler that refreshes the session's groups (include/request-context.mjs). Keep it here.
        installRelationPrepare();
        step.mark("relation-prepare");

        let part = "after";
        try {
            // Issue 0712#027: use the PROMISE form of after() — with NO callback it REJECTS on any
            // pending plugin-registration error. The old one-argument `after(err => …)` callback took
            // OWNERSHIP of that error: logging it did not rethrow, so route registration + listen
            // proceeded and the thread could emit thread:ready with a required plugin (session, upload,
            // static, …) absent or half-initialized — a fail-OPEN boot. Route hooks, error handlers,
            // and listen now run ONLY after the plugin barrier has passed; any plugin error fails this
            // required boot step (Đ → exit → the starter's service-recovery policy) instead.
            await fastify.after();
            step.mark("after");
            part = "route-hooks";
            const routeHooks = await route_hooks.timed({ fastify });
            step.mark("route-hooks", { hooks: routeHooks.timings });
            part = "error-handlers";
            await this.run.setError404();
            await this.run.setError500();
            step.mark("error-handlers");
            let bound = port;
            for (let attempt = 0; ; attempt++) {
                part = "listen";
                try {
                    await ß.context.run({}, () => fastify.listen({ port: bound, host }));
                    step.mark("listen");
                    break;
                } catch (err) {
                    // Only a DYNAMIC thread relocates, and only on EADDRINUSE.
                    // Anything else — a fixed listener's clash included — is the
                    // loud failure it has always been.
                    if (err?.code !== "EADDRINUSE" || ß.thread.portClass() !== "dynamic" || attempt >= 3) throw err;
                    step.mark("listen", { failed: true });
                    part = "port-reacquire";
                    const next = await ß.thread.acquirePort(host);
                    if (next === null) throw err;
                    this.ntc("port " + bound + " was taken between allocation and bind — re-acquired " + next);
                    bound = next;
                    step.mark("port-reacquire");
                }
            }
            // Publish the ACTUAL port into the live registry before anything
            // reads it: the boot line, the thread:ready payload that corrects
            // the master's map, and every other roles.servers.port reader in
            // this thread all take it from here.
            part = "publish-port";
            ß.thread.setPort(ß.THREAD, bound);
            this.log("Server listening on port " + bound);
            step.mark("publish-port");
        } catch (err) {
            step.mark(part, { failed: true });
            step.flushMarks();
            return Đ(err);
        }
    });

    return {
        fastify,
    };
}
