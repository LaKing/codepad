# run - Procedure Loader

Loads async procedures from module `run/` directories (and `run@<thread>` / `run@<role>` variants) into the module export registry and owning context as `this.run.<procedure>`. This is where business logic that performs I/O lives — if code needs `await`, it belongs here, not in `fun/`.

## Contracts

- The procedure name is the file name up to the first `@` or `.` — `proc@admin.mjs` registers as `proc`.
- The default export is the procedure. It is always wrapped as an async function (a sync default still works) and runs with the module context bound to `this`. Exceptions are boxed-logged via `đ(e)` and then rethrown to the caller.
- Named exports become overlay functions attached to the procedure (e.g. `this.run.createUser.validate(...)`); the loader preserves each one's sync/async nature.
- By convention, arguments and return values are single objects, enabling named-parameter destructuring on both sides.
- All `run*` variant directories of a module merge into the same `this.run` container via `Object.assign` — same-named procedures collide.

## Pitfalls

- File-level `name@<suffix>.mjs` filtering compares the suffix against the thread name (`ß.THREAD`) or the run mode (`@dev`, `@prod`) — role names do not work at file level. Use a `run@<role>/` directory for role targeting.
- Overlay (named-export) wrappers have no try/catch: their exceptions propagate to the caller without the `đ` boxed report that the default procedure gets.
- If the default export is missing or not a function, the loader logs an error and skips the entire file — its named exports are not registered either.
- A non-function named export (`export const LABEL = "…"`) is not registered: the loader logs "LABEL is not a function definition" on every boot of every thread that loads the file, and a selftest that imports the file directly still sees it, so nothing fails. Attach the constant to the default export (`scanFootguns.PATTERNS`) or move it to `include/`. `node @boilerplate/tooling/check-run-store-exports.mjs` finds it offline, with file and export name.

Foreign callers use this.ingress(ß.module.<module>).run; no global per-module ß.run buckets exist.
