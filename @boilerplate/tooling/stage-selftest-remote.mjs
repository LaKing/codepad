// @DOC The snippets stage-selftest-run.mjs sends to a thread over `eval`: probe its selftest state, and prepare, use or remove a cancellation signal on a runner whose CLI has no --cancel.
//
// Each function below runs INSIDE the thread, from its source text: it sees that process's ß and its own
// arguments, nothing of this file. It answers one JSON line. The suite itself never runs inside eval: ß.eval has
// its own rejection scope, which changes the verdict of tests about floating rejections.
/* global ß */

// The code to send for `fn(...args)`. It starts with `return`, so the eval command takes it as a function body.
export function snippet(fn, ...args) {
    return "return await (" + fn.toString() + ")(" + args.map((a) => JSON.stringify(a ?? null)).join(", ") + ")";
}

// The thread's state; `id` (a progress file, or a token of prepare) asks whether that request is still known here.
// `lost`: the client that carried `id` ended without its reply. The selftest command awaits load() before it calls
// run(), so a prepared signal still unused once load() is done belongs to a command that never arrived: remove it.
// Only selftest-services.mjs reads `ready` and `ephemeral`: a thread answers before its boot ends, and an ephemeral one skips more.
// Pitfall: a comment inside the body goes to the thread too. test-stage-module-selftest.sh counts the requests in the logged
// arguments of a stub, so the name of the command in such a comment reads as one more request.
export async function probe(id, lost) {
    const S = ß.selftest;
    const slot = () => globalThis.stageSelftestRequests?.get(id);
    if (lost && slot()?.armed) {
        await S.load?.();
        if (slot()?.armed) slot().remove();
    }
    return JSON.stringify({
        // A restarted thread can get the same pid in its namespace; its start time differs.
        identity: process.pid + ":" + performance.timeOrigin,
        features: S?.features ?? [],
        mode: ß.PROD === true ? "production" : ß.DEV === true ? "development" : null,
        ready: ß.READY === true,
        ephemeral: ß.EPHEMERAL_INSTANCE === true,
        // Such a thread exits when its boot work ends (@boilerplate/thread.mjs), whatever request it holds then.
        task: ß.thread?.()?.lifecycle === "task",
        lanes: ß.config?.selftest?.runner?.lanes ?? null,
        running: typeof S?.running === "function" ? S.running() : null,
        inFlight: typeof S?.inFlight === "function" ? S.inFlight() : null,
        request: Boolean(id && (S?.requests?.has(id) || slot())),
    });
}

// Gives the selftest request that carries `token` an AbortSignal. The request's own --first=<token> names it, and is
// taken out again here because a non-empty `first` changes the runner's scheduling; a runner without the "first"
// feature would ignore the flag, so there the next run() is the one. One use: a busy answer uses it up as well.
export function prepare(token) {
    const S = ß.selftest;
    const slots = (globalThis.stageSelftestRequests ??= new Map());
    const original = S.run;
    const controller = new AbortController();
    const named = Boolean(S.features?.includes("first"));
    const slot = { armed: true, controller };
    slot.remove = () => {
        slot.armed = false;
        if (S.run === wrapper) S.run = original;
        slots.delete(token);
        if (slots.size === 0) delete globalThis.stageSelftestRequests;
    };
    const started = new Set();
    const refused = new Set(); // keys whose body the guard did not start
    // A runner without inFlight() has no `signal` either (both came with 0.4.383). There a body that has not started
    // when the cancellation arrives throws instead. Pitfall: tested only on a simulated runner, never on a real one.
    const guardBodies = () => {
        const bodies = new Map([...S.tests].map(([key, t]) => [t, { key, fn: t.fn }]));
        for (const [t, { key, fn }] of bodies)
            t.fn = (...args) => {
                if (controller.signal.aborted) {
                    refused.add(key);
                    throw new Error("run cancelled (stage driver)");
                }
                return fn(...args);
            };
        return () => bodies.forEach(({ fn }, t) => (t.fn = fn));
    };
    // The entry a CLI with --cancel adds itself (clicmd.selftest.mjs). These runners do not mark what they did not start,
    // so a SKIP counts only when the body never started: its reason is then the runner's own, not a test's.
    const cancelledEntry = (results) => {
        const reason = "not run: run cancelled (" + controller.signal.reason.message + ")";
        const keys = results.filter((r) => refused.has(r.test) || (r.skipped && r.reason === reason && !started.has(r.test))).map((r) => r.test);
        return { test: "(cancelled)", pass: false, ms: 0, error: "the run was cancelled; not started: " + (keys.join(" ") || "none") };
    };
    // An older CLI prints an error or a reason as it is, so a line of it could pass for a result, and the readers'
    // patterns stop at every line ending. One line here, as the CLI of this version prints it; that CLI indents a stack,
    // so the other lines of an error go there.
    const firstLine = (r) => {
        const [error, ...more] = String(r.error ?? "").split(/\r\n|[\n\r\u2028\u2029]/);
        const clean = more.length ? { error, stack: [...more, r.stack ?? ""].join("\n") } : {};
        for (const name of ["reason", "note"]) if (r[name]) clean[name] = String(r[name]).replace(/\s*[\n\r\u2028\u2029]\s*/g, " ");
        return { ...r, ...clean };
    };
    async function wrapper(options = {}) {
        if (!slot.armed || (named && !options.first?.includes(token))) return original(options);
        slot.armed = false;
        if (S.run === wrapper) S.run = original;
        const restore = typeof S.inFlight === "function" ? () => {} : guardBodies();
        try {
            const results = await original({
                ...options,
                ...(named ? { first: options.first.filter((key) => key !== token) } : {}),
                signal: controller.signal,
                ...(options.onResult ? { onResult: (r) => options.onResult(firstLine(r)) } : {}),
                // Replaces a caller's own onStart: no CLI that gets here passes one.
                onStart: (key) => started.add(key),
            });
            const shown = results.map(firstLine);
            if (!controller.signal.aborted) return shown;
            const entry = cancelledEntry(results);
            options.onResult?.(entry);
            return [...shown, entry];
        } finally {
            restore();
            slot.remove();
        }
    }
    S.run = wrapper;
    slots.set(token, slot);
    return JSON.stringify({ prepared: true });
}

// Aborts the request prepared under `token`. One that has not called run() yet starts no test when it does.
export function cancel(token) {
    const slot = globalThis.stageSelftestRequests?.get(token);
    slot?.controller.abort(new Error("stage driver"));
    return JSON.stringify({ cancelled: Boolean(slot) });
}
