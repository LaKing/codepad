# store - per-thread in-memory state loader

Publishes each module's `store/` files as state-management functions in the module export registry and owning context as `this.store.<storeName>`. Store files hold module-scoped mutable state (caches, counters, registries) in closure variables; named exports (getters, setters) are the primary interface, and arguments/returns may be any shape.

## Contracts

- The default export is **optional** (unlike `run/`, which refuses to register a file without one). A missing default becomes a no-op; named exports are attached as properties of the default's wrapper, so `this.store.name(...)` invokes the default and `this.store.name.fn(...)` invokes a named export.
- Named **sync** exports stay synchronous — callable without `await`. Named async exports stay async. The default-export wrapper is always async regardless of how the default is declared.
- Non-function named exports are rejected with an error and not registered; `node @boilerplate/tooling/check-run-store-exports.mjs` finds them offline, with file and export name.
- Every call resolves a fresh module resource context, so `this` inside store functions carries the module's loggers, `import`, and imposed APIs.
- **Every store/ file answers three questions in its head comment**, because a store is where state is allowed and the answers are what keep it from leaking:
  1. **Who may write the state?** Name the operations (and through them the callers) that change it; nothing else may.
  2. **What does a caller see of it?** Operations and the values they return, never the raw mutable container: no exported `Map`, `Set`, array or object a caller could change behind the store's back.
  3. **What happens on restart or thread recycle?** State lives in the thread's memory, so a thread restart empties it. Say why that is harmless, or where the durable copy lives.
- An operation a caller needs synchronously is a **named sync export**. The default wrapper is always async, so a store that callers use without `await` has no default export.

A good example is a bounded per-thread ledger of removal reports in a session module. Its head comment answers all three questions. Only the reset path (which announces and then collects the ids it is removing) and the removal hooks (which record what they saw) write to it, through three named sync operations. A caller gets back a report or a yes/no answer, never the `Map` or `Set` behind them. On restart the ledger is empty, which is harmless: each expectation is set and taken within one awaited removal on the same thread, and an uncollected report only ages out under a size cap.

`fun/` is the opposite contract: `node @boilerplate/tooling/check-fun-purity.mjs` refuses a `fun/` file that writes a file-level binding from a function, so state that is more than a speed-only cache moves here.

## Pitfalls

- A store file without a default export still answers `this.store.name(...)`: with a Promise of `undefined`, from the loader's no-op default. Call the named operation (`this.store.name.op(...)`); a forgotten `.op` fails silently.

- File-level `@` suffixes (`name@admin.mjs`) match the **thread name** (`ß.THREAD`) or the run mode (`@dev`, `@prod`). A `name@servers.mjs` file does not load in threads that merely have the `servers` role — use the `store@servers/` directory for role targeting.
- Error handling is asymmetric: the default-export wrapper catches, logs via `đ`, and rethrows; named-export wrappers have **no** try/catch, so their throws propagate unlogged.
- All store directory variants merge into one owning-context container through registerExports; the union remains available as this.store. Foreign callers use this.ingress(marker).store.
