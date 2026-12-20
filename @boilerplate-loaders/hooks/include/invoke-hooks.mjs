// @DOC Per-invocation hook results and failures; callers may distinguish empty output from failed discovery.
/* global ß, đ */
// observe(fn, elapsedMs, failed), optional, times each handler (hook.timed). Without it no clock is read: ordinary calls pay one comparison.
export async function invokeHooks(active, args, observe) {
    const results = {}, failures = [];
    // Decision: iterate a copy taken before the first await. Handlers await, and a live list mutated meanwhile
    // (a concurrent selftest's splice) shifts under the iterator: the next handler is skipped or one runs twice.
    // Membership is deliberately not rechecked per handler: one removed mid-call still runs (module.md, Invocation snapshot).
    const handlers = Array.from(active);
    ß.selftest?.observer?.active?.hooks(handlers);
    for (const fn of handlers) {
        const started = observe === undefined ? 0 : performance.now();
        let failed = false;
        try {
            const result = await fn.call(fn.moduleContext, ...args);
            if (ß.isObject(result)) Object.assign(results, result);
        } catch (error) {
            failed = true;
            failures.push({source: fn.Hook?.(), error});
            đ(error);
        }
        if (observe !== undefined) observe(fn, performance.now() - started, failed);
    }
    return {results, failures};
}
