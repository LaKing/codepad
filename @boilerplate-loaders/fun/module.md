# fun - Sync Function Loader

Loads synchronous utility functions from module `fun/` directories onto the MODULE CONTEXT as `this.fun.<name>()` — reachable from another module through `this.ingress(ß.module.X).fun.<name>` (or `ß.ModuleManager.getModuleContext("X").fun.<name>`, e.g. from a selftest of the owning module). There is no `ß.fun.<module>` registry: the loader calls `ß.ModuleManager.registerExports(module, "fun", fun)` and nothing publishes a global under `ß.fun`. Fun files hold small pure sync helpers (formatters, validators, transformations); anything async or stateful belongs in `run/` or `store/` (see the collection-level Directory Contracts).

## Contracts

- One sync function per file: the default export is registered under the filename up to the first dot (`fun/isEmail.mjs` → `isEmail`).
- Named exports must pass `ß.isSyncFunction`; they become overlay properties on the default wrapper. A non-function named export (`export const SCHEMA = "…"`) is not registered: the loader logs "SCHEMA is not a sync function definition" on every boot of every thread that loads the file. Keep such a constant file-local or move it to `include/`. `check-fun-purity.mjs` refuses a named export whose value is a literal, template, object or array:

```javascript
// mymodule/fun/validators.mjs
export default function isEmail(str) { /* ... */ }
export function isPhone(str) { /* ... */ }

// usage
this.fun.validators(input)          // default export
this.fun.validators.isPhone(input)  // named export
```

- No I/O: a fun file imports no filesystem, process, network or database module. `node @boilerplate/tooling/check-fun-purity.mjs` fails on that and on an async or generator export, with `file:line`; `lint.sh` reports the imports too. Exemptions are the check's `ALLOW` entries, each with its reason.
- No state: no function in a fun file writes a binding declared at the file's top level (reassignment, also in a `for…of`/`for…in` head, `++`/`--`, property assignment, also as a destructuring target, or `delete`, `set`/`add`/`delete`/`push`/`pop`/`splice`/`clear` and the like, also on an element reached through `get`/`at`/`find`/`findLast`). `check-fun-purity.mjs` refuses it with `file:line`. A constant built at the top level and only read (a lookup `Set`, `Map` or frozen object) passes. A speed-only cache passes through an `ALLOW` memo entry, accepted only if deleting the cache changes speed, never the result. Anything else (a ledger, a counter, a registry) belongs in `store/`, whose files answer who writes the state, what callers see and what a restart does (`@boilerplate-loaders/store/module.md`).
- Inside a fun function, `this` is the file-specific module resource context. The first call prepares the file's bindings, including its loggers. Each call gets a fresh shallow copy that inherits from the live module context. Treat the shared functions as read-only.
- **A throw reaches the caller.** The default export's wrapper logs what the function throws via `đ` and rethrows it, as the `run/` and `store/` wrappers do; a named export's wrapper binds the context only, so its exception propagates unreported. A caller that must turn a failing helper into a refusal catches it itself.

## Pitfalls

- An async default export is REJECTED, not registered: the loader logs `Async fun function definition rejected ...` and skips the file (`module.mjs`), so the helper is simply absent from `this.fun` — a `TypeError` at the call site, not a pending Promise. Non-sync **named** exports are skipped the same way. Keep everything sync.
- File-level targeting works as in `run/`: `fun/name@worker.mjs` (or `@dev` / `@prod`) is `this.fun.name` on the targeted thread or mode only. With `name.mjs` beside it both apply on that thread; the collision is reported in red and the targeted file wins.
- Variant directories MERGE into one `this.fun`: `registerExports` creates the container once and `Object.assign`s each processed directory's table (`fun/`, then `fun@<thread>/`, then `fun@<role>/`) into that same container, so a module with both `fun/` and `fun@servers/` sees the union. Only a SAME-NAMED key collides, and the collision is logged (`registerExports: fun name collision on '...'`, `@boilerplate/core/module-manager.mjs`) — the later variant wins. Name variant helpers distinctly unless you mean to override.
