# eval-functions - Controlled dynamic code execution

Defines the global primitives `ß.eval` and `ß.function` for executing dynamically constructed JavaScript with differing levels of isolation. `ß.eval` is the unrestricted admin path; `ß.function` runs source in a Node `vm` context. (The byte-identical `ß.getFunction` duplicate and the unused `ß.script` were removed 2026-07-05, issues #022/#013.)

## Contracts

- **`ß.eval(code, thisArg?, origin?)`** — runs `code` as the body of an `AsyncFunction` in the current global scope, with `thisArg` as `this`: full Node.js access, no sandbox, no timeout. Its only in-repo callers are the CLI module's `eval`/`exec` commands (`@system-modules/cli`), gated by filesystem access to the Unix domain socket in `runtime/processes/cli/`. Must never receive untrusted input.
- Every run is inside `ß.unhandledRejection.evalScope(origin, …)` (`@boilerplate-general/debug-logging`), labelled `origin` or, when omitted, `ß.eval: <first line>`. A promise the code leaves floating may reject after the eval returned without exiting the thread: it is reported once with `đ` under that label. The scope labels and grants nothing; the access and permission context are the caller's.
- **`ß.function(src, context)`** — compiles `src` with `vm.compileFunction`, using the `context` keys as parameter names and a VM context built from `context` as parsing context, then immediately invokes it with the `context` values and returns the call result.
- For user-authored code (calculations, formulas, fox actions) use **`ß.getVmFunction`** from `@database-modules/vmfunctions` instead: VM module isolation plus timeout and byte budgets and permission-gated database access. See that module's `module.md`.

## Pitfalls

- The eval scope follows async context, so long-lived work an eval starts carries it: a timer, a connection or an interval first created from inside an eval (a lazy initialisation it happened to trigger included) reports its later rejections as `đ` under the eval's label instead of exiting with 110. They are still red and still reach devpanel-reporter, as errors rather than crashes.
- A synchronous throw in a callback the eval scheduled (a timer) is an uncaught exception, not a rejection: it still exits the thread with 111.

- Despite its name, `ß.function` does not return a function — it executes the source and returns the result.
- Node's `vm` module is scope isolation, not a security boundary: `ß.function` has no timeout and must not be used for hostile input. Untrusted or user-authored code belongs in `ß.getVmFunction`.
