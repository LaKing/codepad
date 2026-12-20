// @DOC The invocation frame: the lifetime of ONE handler call or request, which per-call memos (relation-rule resolutions) live in — never the identity store
//
// Decision: a frame is its own AsyncLocalStorage, never a key on the identity store. channelio runs every handler of a socket
// in ONE `socketContext` object, so a memo on the store would live as long as the socket (owner decision 2026-11-14: a
// relation is resolved once per handler call and never outlives it). `ß.context.run` does not touch the frame: a nested
// `run({ ...ß.context(), vmDocumentCache })` inherits it, and only an entry point opens one.
// Mechanism: entries that await their whole work use `invoke(store, fn)`; an entry whose callback returns early (the HTTP
// onRequest hook resumes later through an AsyncResource) uses `open` / `enter` / `close` explicitly and closes when the
// response is done. A closed frame answers no memo, so deferred work (a timer after the response) resolves afresh.
// Mechanism (entry snapshot, owner decision 2026-11-14 note 3): the database module installs ONE preparer (its relation
// registry's `prepare`, boot step 2105). `invoke` runs it before `fn` in every frame it opens itself, where the store
// already is the effective actor; an entry that learns its actor later (the HTTP preHandler after the session refresh, an
// MCP tool after its grant refresh) calls `prepare()` itself at that point. The preparer resolves into the frame's memo, so
// the call's later reads hit it and a change made during the call is not observed. `prepared` records the identity keys
// prepared and `phase` tells a resolution whether it runs at entry (the registry's stats count those).
import { AsyncLocalStorage } from "node:async_hooks";

export function createInvocation() {
    const FRAME = new AsyncLocalStorage({ name: "ß.context.invocation" });
    let preparer = null;

    const open = (entry = null) => ({ entry, memo: new Map(), open: true, phase: "running", prepared: new Set() });
    const close = (frame) => {
        if (frame !== null && typeof frame === "object") frame.open = false;
    };
    const current = () => {
        const frame = FRAME.getStore();
        return frame && frame.open === true ? frame : null;
    };
    const enter = (frame, fn) => FRAME.run(frame, fn);
    const memo = () => current()?.memo ?? null;

    // Once per process: a second installer is a wiring fault, never a silent replacement.
    function installPreparer(fn) {
        if (typeof fn !== "function") throw new TypeError("ß.context.invocation.installPreparer: a function is required");
        if (preparer !== null) throw new Error("ß.context.invocation.installPreparer: a preparer is already installed");
        preparer = fn;
    }

    // Resolves the entry snapshot of `store` into the current open frame. A no-op outside a frame or without a preparer; a
    // failure is reported and the call goes on (the registry fails closed by itself). Synchronous when the preparer has
    // nothing to resolve (it answers a key, not a promise): `invoke` then adds no await before `fn`, so a channelio component
    // registers its handlers in the same tick as before (a packet released on the setup ack must find them). Only an actor
    // with something to resolve waits; such a component's early packets are buffered and drained by channelio.
    function prepare(store) {
        const frame = current();
        if (frame === null || preparer === null) return undefined;
        const previous = frame.phase;
        const settle = (key) => {
            frame.phase = previous;
            if (typeof key === "string") frame.prepared.add(key);
        };
        frame.phase = "preparing";
        let answer;
        try {
            answer = preparer(store);
        } catch (e) {
            settle(null);
            đ(e);
            return undefined;
        }
        if (answer === null || typeof answer !== "object" || typeof answer.then !== "function") return settle(answer);
        return answer.then(settle, (e) => {
            settle(null);
            đ(e);
        });
    }

    // Reuses an open `invocation` (pool RPCs of one job), else the current open frame of the SAME entry store (a nested
    // channelio wrapper for the same socket), else opens one; closes only a frame it opened itself. `fresh` always opens a
    // new frame: a coalesced refresh that runs after the call that triggered it must not decide on that call's snapshot.
    async function invoke(runContext, store, fn, { invocation = null, fresh = false } = {}) {
        let frame = !fresh && invocation !== null && typeof invocation === "object" && invocation.open === true ? invocation : null;
        let opened = false;
        if (frame === null && !fresh) {
            const active = current();
            if (active !== null && active.entry === store) frame = active;
        }
        if (frame === null) {
            frame = open(store);
            opened = true;
        }
        try {
            return await FRAME.run(frame, () =>
                runContext(store, () => {
                    const pending = opened ? prepare(store) : undefined;
                    return pending === undefined ? fn() : pending.then(() => fn());
                }),
            );
        } finally {
            if (opened) close(frame);
        }
    }

    return { open, close, current, enter, memo, invoke, installPreparer, prepare };
}
