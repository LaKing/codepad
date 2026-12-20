// @DOC Context-scoped rpc stubs: `rpc.<name>.withStub(stub, body)` makes every accessor of that rpc answer `stub(thread, ...args)` only for calls made in `body`'s own async context.
/* @DOC
The rpc counterpart of the hooks loader's withStub (@boilerplate-loaders/hooks/include/hook-stubs.mjs),
for the same reason: selftests run inside live threads, and a test that assigns a probe to a shared
accessor (database rpc.operation's per-thread entries) hands it to every caller on the thread for as
long as the test runs. A save of a concurrent test then skipped worker consistency without a word, or failed on a
probe that lacked the accessor surface (`.timeout`).

The stub lives in an AsyncLocalStorage store, so it reaches exactly the calls started inside `body`:
awaited calls, timers and promise continuations scheduled there. A call from any other async context
runs the real accessor. It answers the aggregate call (`thread` is null), every per-thread accessor
(`thread` is its name) and the runners `.timeout(ms)` and `.hint()` bind from them. Inbound calls from other threads
are not stubbed: protocol.mjs dispatches them through the handler's own `raw`. Nested `withStub` calls
stack; the innermost stub of an rpc wins. Nothing enters the store outside `withStub`, so a thread that
never stubs pays one `getStore()` per call.
*/
import { AsyncLocalStorage } from "node:async_hooks";

const stubs = new AsyncLocalStorage();

export function withStub(key, stub, body) {
    if (typeof stub !== "function") throw new TypeError("withStub(" + String(key.description) + "): the stub must be a function");
    if (typeof body !== "function") throw new TypeError("withStub(" + String(key.description) + "): the body must be a function");
    return stubs.run(new Map(stubs.getStore()).set(key, stub), body);
}

// `runner` wrapped so a stub of `key` answers it in a stubbed context. The runner's own surface
// (system, raw, getContext) is kept; protocol.mjs reads system/raw from the local accessor.
export function stubbable(key, thread, runner) {
    const accessor = async function (...args) {
        const stub = stubs.getStore()?.get(key);
        return stub ? await stub(thread, ...args) : await runner(...args);
    };
    Object.defineProperty(accessor, "name", { value: runner.name || "runner" });
    for (const property of ["system", "raw", "getContext"]) if (property in runner) accessor[property] = runner[property];
    if (typeof runner.timeout === "function") accessor.timeout = (ms) => stubbable(key, thread, runner.timeout(ms));
    if (typeof runner.hint === "function") accessor.hint = () => stubbable(key, thread, runner.hint());
    return accessor;
}
