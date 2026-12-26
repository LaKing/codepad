# @boilerplate - Core Framework

> **Execution environment:** The source container is for authoring and offline checks only. Framework/application startup, restarts, live CLI, selftests, database operations and browser verification belong on the selected devstage or production host, never in the source container or through a local mount. See `@boilerplate/documentation/deployment-environments.md` for host mapping and remote execution. Historical local-run examples do not override this rule.

Multithreaded, modular Node.js framework using Fastify and Vue 3 with Vuetify.

For installation, see the [Linux guide](platform/linux/README.md) or the [macOS guide](platform/darwin/README.md). The [verification record](platform/darwin/verification.md) covers both hosts.

## Framework Philosophy

Modular design for maintainability and structural stability. Each module should be as self-containing as possible. Modules are building blocks with their own scope, npm packages, and node_modules. They should be replaceable and removable if not needed.

Communication between modules uses hooks for loose coupling, or `this.ingress(ß.module.X)` for direct function access with dependency tracking. Modules are grouped into module collections.

## Code Style

-   ES6 modules with `.mjs` extension
-   Follow ESLint rules; add directives if needed to suppress false positives, avoid using functions before they are defined, and ensure async calls do not lead to race conditions
-   Write a summary of changes into the changelog directory as a new file of its own: `bash @boilerplate/tooling/changelog-entry.sh --framework [--slug <words>]` prints a fresh path, `@boilerplate/documentation/changelog/<YYYY-MM-DD>/<UTC stamp>-<random>[-<slug>].txt`, and creates the day's folder (UTC). One file per change, titled with the current date and time; never write into another change's file, so concurrent changes never touch the same path. The name carries no version: `git_commit` (`@boilerplate/lib.sh`, run by `checkpoint.sh` and `commit.sh`) moves every pending entry into `<YYYY-MM-DD>/<version>/` under the version it commits. Files named `<version>.txt` were the layout before 2026-11-10; they were split into one file per entry that day, and the reader still reads such a file

## Logging

Logging is a first-class part of the framework, not an afterthought. Never use `console.log` / `console.error` in committed code — use the loggers below. (`Ł` is the one development-time exception.) Every logger writes to the thread's stdout/stderr, which is captured into `runtime/log/<startdate>/project.log` with the thread's `logging_prefix`; the higher-level loggers additionally translate bilingual markers and may surface to clients via `log-notifications`.

**One writer.** Every line reaches fd 1 or 2 through `writeLine` (`@boilerplate/logging/include/writeLine.mjs`, published as `ß.LOGGING.writeLine`): the loggers, `ß.try`, `ß.FrameworkError`, the boot log, the direct sinks of `@boilerplate-general/debug-logging` (`Ł`, `đ`, `Đ`, `ß.trace`, `ß.checkpoint`, the imposition and unhandled-rejection reports), and the kernel's own lines — the master's, the broker's, the loaders' and the boot manager's — through `logging/include/print.mjs` (`out`, `error`, `lastWords`). It is synchronous and never throws. A text longer than a pipe's atomic write (4096 bytes) is cut at line ends, so lines stay whole however many threads share the log. A full log is waited for a bounded time, then the text is dropped and counted, and the loss is reported once lines get through; the report before a `process.exit` waits once more (the `patient` argument, `print.lastWords`). A report by a sink that otherwise goes on living — `đ`, a logger — is made last words by the site that exits after it: `ß.LOGGING.patiently(() => đ(err))`, as the kernel does for a thread's uncaught exception (exit 111), a failed boot (`@boilerplate:thread:init`, a required boot step) and a failed import. `console.*` is not an alternative: its stream queues what a full pipe did not take, and `process.exit()` discards that queue, so a fatal report would be lost exactly when the log is busy. ESLint refuses `console` in the kernel and in `debug-logging` (`no-console: error` in `tooling/eslint.config.mjs`); standalone tooling and CLI clients keep it. Selftests observe output at the same point: `ß.LOGGING.captureLines(fn)`.

### Choosing a logger: two questions

1. **What kind of event is it?** → picks the **colour**.
2. **Is it low-level/internal, or a high-level status the operator should read?** → picks the **abbreviated** vs **full-word** name.

**Colour = kind**

| Colour | Routine         | Positive / success | Attention / warning | Error           |
| ------ | --------------- | ------------------ | ------------------- | --------------- |
|        | gray            | green              | yellow              | red             |
| logger | `log` · `debug` | `msg` · `message`  | `ntc` · `notice`    | `err` · `error` |

**Abbreviated vs full word**

-   **Abbreviated** (`msg`, `ntc`, `err`) — low-level / internal / **raw**. Bilingual `¤¤…¤¤` markers are **not** translated. `err` is the system/framework-internal error.
-   **Full word** (`message`, `notice`, `error`) — high-level / operator- or user-facing. Args are passed through `ß.translateEn`, so bilingual markers render in the log language. `error` is the user-facing error.

This is the rule that resolves every name: same colour = same kind; the longer name is the higher-level, translated variant.

### Full reference

Each logger exists as a global `ß.<name>(...)` and, inside a module, as `this.<name>(...)`. They are the **same** function — the module form binds the module/file as an origin prefix on the line, so prefer `this.*` inside modules so log lines carry their source. All accept `console.log`-style varargs.

| Logger       | Colour       | Stream                     | Translates `¤¤` | Returns       | Use for                                |
| ------------ | ------------ | -------------------------- | --------------- | ------------- | -------------------------------------- |
| `log`        | gray         | stdout                     | no              | —             | business-as-usual flow                 |
| `debug`      | gray         | stdout (only if `ß.DEBUG`) | no              | —             | diagnostics safe to leave in           |
| `msg`        | green        | stdout                     | no              | —             | low-level success / step done          |
| `message`    | green        | stdout                     | yes             | —             | high-level success / status checkpoint |
| `ntc`        | yellow       | stdout                     | no              | —             | low-level attention                    |
| `notice`     | yellow       | stdout                     | yes             | —             | high-level notification                |
| `err`        | red          | **stderr**                 | no              | `Error`       | system / internal error                |
| `error`      | red          | **stderr**                 | yes             | `Error`       | user-facing error                      |
| `try(fn, …)` | red on throw | —                          | —               | result / logs | try-catch wrapper                      |

`err` and `error` return a fresh `Error`, so they compose: `throw ß.err(...)` or `return ß.error("¤¤&en …¤¤&hu …¤¤")`.

All eight colour loggers are thin wrappers around one factory (`logging/include/makeLogger.mjs`), parameterized by colour, stream, translate flag, and return-Error flag; each wrapper keeps its own `registerExtender` registry — the attachment point through which `log-databases`, `log-notifications` and `devpanel-reporter` observe log lines. `đ`, `Đ` and unhandled rejections bypass these loggers; their extension point is `ß.faultListeners` (below).

Yellow is attention for the reader of the log, not a fault: `devpanel-reporter` opens issues for red lines, `đ`, `Đ` and unhandled rejections only, never for `ntc`/`notice`. A real fault is logged red.

The red loggers (`err`, `error`, `try`) are fault sinks too and honour the shutdown-interruption rule (§ Shutdown, "Shutdown interruptions"): while the thread is leaving, a red line that a participant's classifier claims becomes one notice `shutdown interruption (err|error|try): <participant>: …` and reaches no red-line extender, so `devpanel-reporter` records nothing (`logging/include/shutdownInterruption.mjs`). The coordinator is asked about every object argument and then about the line's text, because a caught error is usually re-logged flattened — `ß.error("x failed: " + e.message)`. While running, and for unclaimed lines, nothing changes.

### Authoring-time logging — `Ł` (devlog)

`Ł(...args)` is the logger meant to be used **while writing code**. It prints the value plus a clickable source location (`file:line`) for IDE/terminal navigation, and returns its first argument so you can wrap an expression inline without restructuring: `const x = Ł(compute())`. Background-coloured variants `Ł0`–`Ł9` help separate concurrent traces. `Ł` is encouraged during iteration (by humans and AI alike) — it is the sanctioned alternative to `console.log`. Treat it as development scaffolding: fine to commit while a feature is in flight, but it signals "still being worked on."

**Shipped code carries none, and a gate enforces it.** `@system-modules/tester@dev/selftest@worker/no-shipped-devlog.mjs` scans every `.mjs`/`.vue`/`.js` in the repository and fails on any LIVE `Ł` token. It cooks the source first — comments, strings and template TEXT vanish, `${…}` interpolations stay code — so prose, quoted examples and dead commented-out scaffolding never trip it; only code that will actually run does. Two exemptions, both CONDITIONS rather than a path list: the module that IMPLEMENTS the glyph (resolved from the namespace map; an unresolvable owner FAILS the test), and an adjacent `@devlog-allowed <reason>` comment on the token's own line or the one directly above, with a non-empty reason and the marker itself in a comment rather than in executable text. Scope is a condition as well, and it ANCHORS: `node_modules`/`.git` are skipped wherever they sit, `var`, `workspace` and `documentation` only at the repository root — a shipped module named `documentation` is code and gets scanned. The legitimate callers today are the glyph's browser-side definition, the published vmFunction sandbox global, and the selftests that ASSERT on glyph output. Policy and the marker contract are documented in `@boilerplate-general/debug-logging/module.md`.

The same rule reads forward to per-EVENT logging generally: a line whose volume is proportional to traffic — one per streamed delta, one per audio chunk, one per malformed call — is wrong at every colour and level, `ntc` included. Aggregate it, drop it and let the caller report through its own result, or gate the detail behind `ß.DEBUG`. A bound keyed on a value the CALLER supplies (a tool name, a client id) is not a bound.

### Logging throws — `đ` (determinator) and `Đ` (detonator)

These are **logging throws**: instead of a bare `throw` or `console.error`, they print a boxed report with the fully parsed stack (clickable frame links) plus any context args you pass, then either continue or exit. Both are short, unified, and far more diagnosable than ad-hoc error logging — prefer them.

| Glyph | Name         | Behaviour                                         | Returns                                                     |
| ----- | ------------ | ------------------------------------------------- | ----------------------------------------------------------- |
| `đ`   | determinator | Log the error and **continue**                    | the `err` (and passes `null`/`undefined` through untouched) |
| `Đ`   | detonator    | Log the error and **exit** the process (code 101) | never returns                                               |

```javascript
// đ — survivable error: log with context, keep running
try {
    await refreshCache();
} catch (e) {
    đ(e, { stage: "refresh" });
    return stale;
}

// Đ — unrecoverable: a degraded process is worse than no process
const db = (await connect()) ?? Đ(new Error("database unreachable at boot"));
```

Because `đ`/`Đ` pass `null`/`undefined` through, they are safe as inline guards. Encountering either in the logs always indicates a real error — they are production-legal but never silent.

**And `verify.sh` enforces that.** `scan_log` fails a boot on every box header in its window (`BOX_PATTERN`, `^┏━━━ (đeterminate|ĐETONATE) `), with **no exemptions**: the `test:<key>` tag proves which test was running, never that the error was expected, so a tagged box fails exactly like an untagged one. Both branches of the rule are pinned offline by `verify.sh --log-scan-check <dir>` (driven by `selftest-cli`'s `verify-log-scan`), because a green run can only ever demonstrate the positive one.

Two obligations follow for anyone writing code or a test:

-   **An error a test EXPECTS is declared at its source** with `ß.selftest.captureErrors()`, which collects the report instead of writing it. That is the only mechanism the gate honours. Do not reach for the tag, and do not divert `đ` out of `project.log` to quiet the scan — the log line writer is the chokepoint `assistant/confidential-tool-logging` captures at (`ß.LOGGING.captureLines`). `selftest.report` names what each test let through (`undeclaredRedLines`); the contract is in `@boilerplate-loaders/selftest/module.md`.
-   **A `đ` is for a fault the SERVER owns.** A client-caused failure is not one: the Fastify error handler classifies before it logs, and a 4xx produces no line of any colour (`@fastify-modules/fastify/module.md`). Before this was true, 32 of 32 boxed reports on the prod host were one canonical-path 403 — the framework's highest-signal diagnostic channel was 100% noise.

**Observing them: `ß.faultListeners`.** The boxes go straight to the log line writer, not through a logger, so the logger extenders never see a `đ`, a `Đ` or an unhandled rejection. `ß.faultListeners.register(fn)` (`@boilerplate-general/debug-logging`) is their extension point: each of the three sinks calls `fn({ source, headline, args, frames })` synchronously before it prints, with what the box prints (redacted inside a confidential scope) and never for a `ß.selftest.captureErrors` error. `Đ` exits right after the call, so a listener that must outlive it works synchronously. The consumer is `@system-modules/devpanel-reporter`, which records each fault on disk and reports it to devpanel; a listener never parses log output.

### Bilingual log strings

The full-word loggers (`message`, `notice`, `error`) translate bilingual markers, so you can log them directly and they render in the log language:

```javascript
this.notice("¤¤&en Cache rebuilt ¤¤&hu Gyorsítótár újraépítve ¤¤");
```

### Selftest output is separated from operational output

`runtime/log/<startdate>/project.log` records what the SYSTEM did. In development the tester thread runs every module's selftest suite after each boot, and those suites deliberately provoke refusals, stub sessions and probe operations — 4,020 yellow warnings in one boot, none of them real. A genuine warning among thousands of synthetic ones is a warning nobody finds.

A line produced inside a registered selftest is therefore **attributed by construction, and routed**:

| Stream | Where a test line goes | Why |
| --- | --- | --- |
| fd 1 (`log` `debug` `msg` `message` `ntc` `notice`) | `runtime/log/<startdate>/threads/<starter>.<thread>/<attempt>/tests.log`, prefixed `test: <module>/<name>` | the noise |
| fd 2 (`err` `error` `try` `FrameworkError`) | **stays in `runtime/log/<startdate>/project.log`**, prefixed the same way | `verify.sh` fails a boot on a red line; a red hidden in another file is a scanner that can no longer see failures |
| direct sinks (`Ł` `đ` `Đ` `trace` `checkpoint`) | stays where it is, box header carries the key | an authoring/diagnostic trace's value is its position in the stream — and the log line writer is the chokepoint `assistant/confidential-tool-logging` captures at (`ß.LOGGING.captureLines`), so DIVERTING them would re-plumb the primitive a confidentiality assertion sits on (attempted and reverted 2026-08-19; ratified as tag-don't-divert by log-noise-debt AC4). The tag is attribution only: `verify.sh` fails on a `đ`/`Đ` box header whether or not it carries one |
| dump files (`epilog` `bplog`) | their own `ß.BPLOG` file, first line carries the key | never in `project.log` to begin with |
| `log-databases` persistence | **skipped** (`system.logs` is an operational record) | see `ß.selftest.probe` below |
| `log-notifications` | unchanged — extenders always run on the caller's unmodified arguments | three selftests assert on extender behaviour |

The decision has exactly one implementation, the global `ß.selftestRoute()` (`@boilerplate/logging/ß.selftestRoute.mjs`), which returns `false` or `{ key, probe }`. Three properties matter:

-   **The marker's authority is the server-side selftest frame and nothing else.** `ß.selftest.run` sets it on the `ß.context` store; `ß.context` carries it across nested context switches and privilege elevation; the RPC ctx envelope and the vmFunction pool's host-only job metadata carry it over the two internal hops. It is **never read from a packet, a header, a socket field or any other caller-supplied input** — a client-settable log router would let a caller make the warnings its own traffic provokes disappear from the operator's log, which is strictly worse than the noise. The consequence is accepted: a line a browser-side E2E fixture drove through a socket handler is **not** attributable and stays operational.
-   **It decides; it never writes.** A sink that never calls it has no code path to the test file, so an unclassified sink is OPERATIONAL by API shape. The worst case of a missed sink is noise — never silence.
-   **`ß.selftest.probe(fn)`** keeps the scope active but sends the line to the operational destination, tagged. That is how a test asserts on a real sink (log persistence, socket delivery) without shedding its attribution.

Nothing about a key's SHAPE may declassify a line. The key is `module + "/" + name` with no length constraint, so the guard bounds what it RENDERS (120 chars, then `…`) and classifies regardless — a cap that answered `false` for a long key would silently put every line of an ordinary test into the operational log, which is precisely the "the next selftest someone writes is not on the list" failure this mechanism exists to prevent.

`verify.sh` scans the test sinks for the CRASH markers as well (they are matched on TEXT and some of their producers are not red), and windows each sink like `project.log` — with one difference that is easy to get wrong: a sink belongs to ONE process. `starter.sh` retains dated logs and selects a fresh run at master start and `makeLogger` opens the file `"w"` on the process's first test line, so after any restart the pre-run line count is a window onto a file that no longer exists. Restarted sinks are scanned WHOLE, a sink that shrank is rescanned from line 1, and the scan prints how many lines it read — "clean" over an empty window otherwise reads exactly like "clean" over the run's whole output.

Pinned by `@system-modules/selftest-cli/selftest/log-attribution.mjs` (both directions, on every thread — including a boot-time witness taken outside any test and an over-long key), `selftest@servers/log-attribution-rpc.mjs` (the cross-thread hop) and `selftest@worker/verify-sink-window.mjs` (the scanner's window over the sinks, via `verify.sh --sink-window-check`).

### Glyph ↔ name map

The single-character loggers are global aliases; this is their mapping (handy when grepping — the glyphs are unique and collision-free across the codebase):

| Glyph           | Global name      | Role                   |
| --------------- | ---------------- | ---------------------- |
| `Ł` (`Ł0`–`Ł9`) | `ß.devlog`       | authoring-time devlog  |
| `đ`             | `ß.determinator` | log-and-continue throw |
| `Đ`             | `ß.detonator`    | log-and-exit throw     |

### Rules of thumb

-   No `console.log` / `console.error` in committed code — use the loggers above (`Ł` excepted, for active development).
-   Inside a module, prefer `this.*` over `ß.*` so lines carry their origin.
-   Pick colour by kind; pick abbreviated vs full word by raw-internal vs user-facing.
-   Reach for `đ`/`Đ` instead of a bare `throw` or `console.error` whenever you want a diagnosable error report.

## Architecture

### Global Namespace (`ß`)

The framework uses a global `ß` object as its namespace. A file named `ß.<name>.mjs` at a module root publishes `ß.<name>` (the rule is below). The namespace is populated at boot time and **soft-sealed** after initialization — top-level bindings become non-writable via `@boilerplate/core/seal.mjs` so accidental reassignment fails, but the seal is not a deep freeze: nested runtime state (Collections, stores, Maps, sockets, module contexts, prototype chains) remains mutable by design. Use closures for genuine immutability guarantees; see `ß.context.runAsSystem` for the canonical pattern.

**What a `ß.<name>.mjs` file publishes** (`core/core-loader.mjs`; the core loader is the one loader every module gets, in every wave):

| The file's default export | `ß.<name>` is |
|---|---|
| an **anonymous** function (`export default function () {…}`, an arrow) | what the function **returns**: it is called once at load, awaited, with the module's loader context as `this`. This is how a constant, an object or a factory built at load is published. |
| a **named** function (`export default function now() {…}`) | the function itself, bound to the module's loader context. |
| any other value | that value. |
| missing | nothing: the thread exits `50`. |

`ß.<a>.<b>.mjs` publishes `ß.a.b` (the file of `ß.a` loads first). Files of a module load in name order, parents before members.

**Two files, one name.** The first file to define a name wins; a later file claiming it is skipped and reported in red (`core-loader: ß.<name> already defined — skipping`), and so is a file whose name is already a member of a namespace another file published. One case is silent on purpose: a top-level name the bootstrap set before any module loaded (`ß.CWD`, `ß.THREAD`, …) keeps its value, and the module file of that name is only the fallback for a process started without it.

**Named exports are the only public sub-surface of a `ß.<name>.mjs` file.** The core loader re-wraps what it publishes: the default export becomes `ß.<name>`, and each NAMED export becomes a property on it (`export { helper }` → `ß.<name>.helper`). An in-file property attachment (`fn.helper = …` before `export default fn`) does NOT survive the re-wrap — it silently reads as `undefined` at runtime, which is how `ß.getVmFunction.fromCode` was a dead public API for months (audit 0723). An in-file `ß.<other> = …` side-assignment survives only when no `ß.<other>.mjs` file re-publishes that name. When extending a core file's public surface, export by name; pin new surfaces with a selftest (see `@database-modules/vmfunctions/selftest@worker/vm-native-exports.mjs` for the pattern).

### Module Collections

Framework-level collections (prefixed with `@`):

-   `@boilerplate/` — Core framework
-   `@boilerplate-general/` — General utilities and constants
-   `@boilerplate-loaders/` — Loaders that define what each directory type in a module does (see `@boilerplate-loaders/documentation.md`)
-   `@database-modules/` — Database operations (MongoDB via `ß.database()`)
-   `@fastify-modules/` — HTTP server, Socket.IO, sessions
-   `@vue-modules/` — Vue/Vite/Vuetify frontend stack
-   `@admin-modules/` — Admin panel UI
-   `@login-modules/` — Authentication
-   `@system-modules/` — System utilities, CLI, MCP server
-   `@sensor-modules/` — Sensor data handling

Application-level collections may use any naming prefix and live in the APPLICATION's own project, never in the framework repository — `D250-modules/` in `/srv/d250.hu-project`, `flexpont-modules/` in `/srv/flexpont.com-project`, `@codepad-modules/` in `/srv/codepad4-project`. Those projects uplink the `@` collections above (normally as symlinks) rather than copying them.

A collection is a namespace for FILES, not for module identity: the `@` prefix and the collection name are not part of a module's name, and one module name belongs to exactly one collection across the whole deployment. See § Creating Modules for the rule and the check that enforces it without a boot.

### Module Structure

Each module can contain:

| File/Directory | Purpose |
| --- | --- |
| `module.md` | Module documentation (first non-heading line becomes the index description) |
| `module.mjs` | Module initialization, returns context extensions |
| `module@<thread>.mjs` | Thread-specific or thread-group specific initialization |
| `threads.mjs` | Thread definitions (name, logging_prefix, roles, port) |
| `listeners.mjs` | Ports of listeners that are not threads, declared to the master (§ Ports) |
| `ß.<name>.mjs` | Exports to global `ß` namespace |
| `fun/` | Synchronous utility functions |
| `run/` | Async procedures for business logic |
| `store/` | State management with module-scoped data |
| `hooks/` | Hook implementations |
| `rpc/` | RPC endpoints |
| `aid/` | AI/MCP tool definitions |
| `commands/` | Validated, previewable commands, one registry entry for UI channels, Fox leaves and command aids |
| `config/` | Configuration file definitions |
| `documents/` | Seed wrappers, processed by the document loader |
| `selftest/` | Regression tests; thread/role directory targeting applies |
| `<pattern>/` | Program-defined collection definitions (basedata, datapoints, etc.) |
| `skills/<name>/SKILL.md` | Claude Code skill playbooks owned by the module — projected into `.claude/skills/` and `.agents/skills/` by the doctag skill linker (see `@system-modules/documentation/module.md`) |
| `<build>.vue/` | Vue components for specific builds |

Loaders define the contract for each directory type — see `@boilerplate-loaders/documentation.md` for the full reference.

### Installation Scripts

The generated `project.service` runs as the application user with `AmbientCapabilities=CAP_NET_BIND_SERVICE`, allowing HTTPS/HTTP listeners on privileged ports without modifying each newly installed Node executable. Installation preserves existing `authorized_keys` entries. The `tooling/authorize-key.sh` helper compares public-key fingerprints and appends only missing keys, retaining existing options, restrictions and comments. The same check runs on repeat installation, even when the user's key pair already exists. Pass public-key content over stdin when repairing authorization; run the helper as the account that owns `authorized_keys`.

`@boilerplate/tooling/uplink-boilerplate.sh` links whole framework collections and the root `version` into the current working directory. Run it from the destination project root, using the script's absolute path for a fresh project. The framework source defaults to `/srv/v4-devel`; override `BOILERPLATE_SRC` when needed. Existing real files/directories are preserved. This helper is for hosts that can access the framework source; deployments without that shared source must copy the code, as D250's `deploy-devstage.d250.hu.sh` does.

Modules declare their external dependencies via shell scripts. The framework's `install.sh` discovers and runs all matching files during deployment:

| Script   | Purpose                                            | Execution context                                                                                               |
| -------- | -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `npm.sh` | Node.js package installation (`npm install ...`)   | Runs from the **module directory** — packages install into the module's own `node_modules/`                     |
| `dnf.sh` | System package installation (`dnf -y install ...`) | Runs from the **project root** — for system-level dependencies (e.g., ffmpeg, MongoDB)                          |
| `vue.sh` | Frontend npm dependencies                          | Read (not executed) by `tooling/dependencies.mjs`, which prepares the frontend tree before boot; the builder only verifies it |

Each module owns its dependencies. The `npm.sh` script typically contains a single `npm install <package>` line. Modules should not share `node_modules/` — each has its own.

Always use `this.ingress(ß.module.X)` to pull in functionality from other modules (guard captures with `this.impose()`). Run the first ingress of each target module during boot (§ ingress, impose and import). Keep modules independent.

### The Module Context (`this`)

Every loaded function in a module — `module.mjs`, and every file under `run/`, `fun/`, `store/`, `hooks/`, `rpc/`, `aid/`, `commands/`, `*.channel/`, `selftest/`, the database `collection/` functions, and the field/format templates — is invoked with the **module context** as `this`. The module context is the single object that represents the module at runtime. It carries:

-   the module's identity (`this.repository`, `this.collection`, `this.module`, `this.file`),
-   its loggers (`this.log`/`this.err`/`this.notice`, origin-stamped per file),
-   the framework accessors (`this.impose`, `this.ingress`, `this.invoke`, `this.import`, `this.bootstep`),
-   and **everything `module.mjs` returns**.

**`module.mjs` contributes its return value to the module context.** When `module.mjs` finishes, the core does `Object.assign(Context, await module_default() || {})` — so whatever object `module.mjs` returns is merged onto the shared module context. After that, those keys are reachable as `this.xyz` from _every_ function in the module:

```js
// some-module/module.mjs
export default async function () {
    const helper = this.impose(this.ingress(ß.module.other).fun.helper);
    return { helper, label: "¤¤&en Hi ¤¤&hu Szia ¤¤", catalog: [] };
}
// some-module/run/doThing.mjs
export default async function () {
    this.helper();          // ← contributed by module.mjs
    return this.label;      // ← contributed by module.mjs
}
```

**This is the canonical way to share state, constants and wired functions _within_ a module: return them from `module.mjs` and read them as `this.xyz`.** Plain helper code lives in the module's own `include/`; `module.mjs` imports it and returns it, the wired files read it as `this.xyz` (see "Includes" below); another module's files, `include/` included, are never imported.

#### Per-resource contexts — read vs. write

For per-file logging origins, each file actually receives its **own** per-resource context object (`getModuleContextForResource(module, file)`), prototype-chained to the shared module context (`Object.create`). Two consequences that matter:

-   **Reading `this.xyz` works everywhere** — the per-resource context inherits from the shared one via the prototype chain, so module-context keys (and any object returned by `module.mjs`) resolve live — including keys added after the per-resource context was created.
-   **Assigning a _new_ property (`this.newThing = …`) inside a `run`/`fun` does NOT persist** — it lands on that call's throwaway per-resource object. To hold **mutable** state, have `module.mjs` return a **holder object** and _mutate its properties_:

    ```js
    // module.mjs — return a holder
    return { schema: { format: null } };
    // run/register.mjs — MUTATE the returned object (shared by reference); do NOT do this.schema = {…}
    this.schema.format = someFormatFn;
    // run/use.mjs — read it
    if (this.schema.format) Collection.format.set(this.schema.format());
    ```

#### Load order, and wiring across modules

All `module.mjs` files of a wave run **concurrently** (`Promise.all`; § Boot order), so during `module.mjs` you cannot assume another module's `module.mjs` has finished — its contributed keys may not exist yet. **Boot steps run after every `module.mjs` completes**, in ascending order. So any wiring that depends on another module's context (e.g. a provider pushing a value into a consumer's holder) must happen in a **boot step**, not in `module.mjs`:

```js
// provider module.mjs
this.bootstep(2000).register(this.run.provideSchema); // pass a RUN — it gets the module context
// provider run/provideSchema.mjs — by 2000 the consumer's module.mjs (and its holder) is in place
export default function () {
    this.ingress(ß.module.consumer).run.registerSchema(this.fun.schemaBuilder);
}
```

Pass a **`run`** to `bootstep(n).register(...)` (a run is invoked through its runner wrapper, which restores the module context as `this`). An inline `function(){…}` passed to a boot step is called bare — it has **no** `this`.

#### Includes (`include/`) — private to the module

`include/` holds a module's **private helper code**: plain ES modules that no loader wires. An include gets no module context; it receives what it needs as arguments (or is called with `.call(this)`). Put code there when several files of the module share it, when a selftest exercises it directly as a unit, or when an oversized `module.mjs` is split, and it does not fit a loader directory's contract. **[checked: offline gate (framework) `check-include-imports.mjs`, shrink-only allow-list; Modularity 02]** A module entrypoint (`module.mjs`, `module@<suffix>.mjs`) over 250 lines fails `check-module-entrypoint-lines.mjs`; it is split by responsibility, never by line count.

-   **Where:** at the module root (`<module>/include/`) or inside a module subdirectory (`aid/include/`, `vue/include/`, `run/include/`, …); the same rule applies to both.
-   **Who imports it:** the module's entrypoint, `module.mjs` or `module@<suffix>.mjs`, as `./include/x.mjs`, and returns what the module's other files need. Hooks, `run/`, `rpc/`, `aid/`, `store/` and `documents/` files read it as `this.x`: they do not climb out of their directory with `../include/x.mjs` (owner decision 2026-12-26). The module context is the one place that shows what the module's files share, and a file keeps working when it moves. A seed's exported function has this context too: `permissions: this.fieldStaffGrants()`.
-   **Exceptions, where no module context exists or the include itself is the subject:** an include imports a sibling include (`./other.mjs`); a file reads an `include/` of its own directory (`run/include/`, `vue/include/`) as `./include/x.mjs`; code that runs when the file is loaded, before any context (a top-level constant of a seed, a wired file's export other than its handler); Vue sources; module tooling and child processes; a selftest that exercises an include as a unit.
-   **Existing files:** many still import `../include/…`. Do not copy them. Change such an import when you edit the file for another reason. They are frozen by path in `check-include-climbs.allow.txt` (an application's in `include-climbs.allow.txt` at its root), lists that only shrink. **[checked: offline gate `check-include-climbs.mjs`, application modules included]**
-   **Who may not:** a file of any other module, by any path: relative, computed (`path.join(…)`, `new URL(…)`) or alias. Another module's behaviour is reached through `this.ingress(ß.module.X)`; a helper several modules need moves to a module that publishes it (`fun/`, `run/`, or a `ß.<name>.mjs` primitive its callers impose).
-   **Checkable form:** a violation is an import (static, `import()`, `this.import()`, or a computed path that resolves to a file) whose target lies in a directory named `include` inside module M while the importing file lies outside M. Sources outside every module (`@boilerplate/`, `DEMO.mjs`) are not in scope.
-   **Checked:** `node @boilerplate/tooling/check-include-imports.mjs` (§ Developer Tooling; an offline gate (framework) the tester's boot selftest runs, § Modularity rules) reads every form above offline, in `.mjs` files and the `<script>` blocks of `.vue` files, and names each violation as `file:line`. A computed `import()` or `this.import()` is evaluated statically (string literals, template text, `+`, same-file `const` bindings, `path.join`/`resolve`, `new URL("…", import.meta.url)`): a value known in full is judged like a written specifier, one with a run-time prefix such as `ß.CWD` by its normalized known tail; a path built from run-time values only is not seen. A path that only reads another file's text, runs a shell script or resolves a package is not an import.
-   **A frontend helper another module's Vue source needs:** Vue code has no module context, so the publishing module places the plain ES module in its `vue/` tree outside every `include/`, and the consumer imports it through the `@/<module>/…` alias: `@/channelio/ComponentHandler.mjs`, `@/vuetiform/moldDiff.mjs`, `@/vuetiform/draftEpisode.mjs`, `@/vuetiform-codemirror/vuetiform-components/getExtensions.mjs`. Such a file is the module's public frontend surface. A `.mjs` in a `*-components` directory is not collected as a component (the builder collects only `.vue` there, `@vue-modules/vite/run@builder/collect.mjs`). When server code of another module needs the same helper, the owning `module.mjs` imports it and returns it on its context (vuetiform's `draftEpisode`/`draftBase`), so a selftest reads it through `this.ingress(ß.module.X)`, never by path.
-   **Known violations:** none. The six frozen in `@boilerplate/tooling/check-include-imports.allow.txt` on 2026-10-09 are fixed, and `CEILING` and `CENSUS` are zero, so any entry there fails. No relative one is left either (Modularity 15c emptied `check-relative-imports.allow.txt`; such an import fails both checks).
-   **Parts in the module's own internal directory:** a file that lives in a documented internal directory of its module, one `check-module-dirs.allow.txt` accepts with a reason (for example `vmfunctions/isolation/`), may keep its parts as **sibling files in that directory** instead of `include/`. That is the right place when the code is pinned there: the worker pool resolves its worker as `new URL("./worker.mjs", import.meta.url)` (in its part `isolation/pool-workers.mjs`), so the entry `isolation/pool.mjs` and its parts `isolation/pool-*.mjs` stay beside `worker.mjs`. Such parts follow the include rules above: private to the module, plain ES modules no loader wires, and none of them imports the file it was split from.

### Module Dependency Architecture — the pyramid

The framework's central architectural invariant: **modules form an acyclic dependency graph — a pyramid.** Foundational modules (id minting, the database layer, type/logging primitives) sit at the bottom; application modules (views, fox features, domain logic) at the top, depending downward. There are no cycles. This is what lets the framework be a _framework_ — a foundational subset can be lifted out to spawn a different app, because nothing foundational depends on anything application-specific.

Three rules make and keep the pyramid:

1. **Cross-module access is DECLARED, never ambient.** A module reaches another only through `this.ingress(ß.module.X)` — which returns X's context (`.run.y` / `.fun.z` / `.database(...)`), records a caller→X edge, and is checked against the pyramid. (`this.impose` is the legacy value-form verb; same contract.) You do **not** reach across modules with a bare `ß.run.X` global (those per-module loader namespaces are closed — `ß.run`/`fun`/`store`/`rpc` no longer carry other modules' surfaces), nor with a relative file import into another module's directory. `ß.module.X` itself is an inert marker (identity only, no capabilities) — naming a module is not the same as reaching into it.
2. **Within-module sharing is the module context** (`this.xyz`, contributed by `module.mjs`'s return) for state and wired functions — see "The Module Context" above — and the module's own `include/` for plain helper code. Never another module's `include/` or any other file of another module.
3. **Cross-module _pushed_ state inverts through a boot step.** When module A must give B a value B can't pull (a sync handle, a schema), B returns a holder from `module.mjs` and A pushes into it from a `run` registered as `this.bootstep(n).register(this.run.wireX)` — after all `module.mjs` have run. This (and IoC hooks, `ß.hooks.name`) is how a dependency cycle gets broken: the lower module declares no dependency on the higher one; the higher one registers down.

**Enforcement is automatic and fatal.** `@system-modules/namespace-scan` statically parses every backend `.mjs` at boot, builds the dependency graph from the declared edges, and the admin boot gate calls `process.exit(109)` if it finds a cycle or a bare cross-module consumer. A regression can't merge silently — it fails the boot. The same verdict is checked offline, without booting, by `node @boilerplate/tooling/check-namespace-scan.mjs` (§ Developer Tooling), which names every violation as `file:line`. The scan also tracks the still-global **service factories** (`ß.database` ~387 sites, `ß.id`, `ß.translate`, …) as _report-only_ edges: they are the heaviest dependencies and the last part of the surface not yet closed, so the scan surfaces the latent cycles they would form (the "Phase 4" work) without gating them yet. A module that calls a service factory declares it with `this.impose(ß.<name>)`, which records the dependency; this is checked offline by `node @boilerplate/tooling/check-service-factory-imposes.mjs` (§ Developer Tooling); its shrink-only allow-list is empty. Whether an application's own module subset still defines every factory its modules call or impose is checked by `node @boilerplate/tooling/check-factory-closure.mjs`. There are no optional dependencies: code that branches on whether another module or a factory is present, or imposes conditionally, is refused by `node @boilerplate/tooling/check-optional-dependencies.mjs`.

The current shape is visualized in **`runtime/application-documentation/module-hierarchy.md`** (auto-generated: a collection-level dependency graph + the module rank pyramid, foundational at the bottom). The full design and migration history are in `@boilerplate/documentation/closed-namespace-module-system.md` and `@boilerplate/documentation/archive/closed-namespace-migration-log.md`.

### Modularity rules: what is enforced

Each module rule, and whether something fails on a violation. **[checked: …]** names what fails, where, and over which scope; **[convention]** means nothing enforces it yet, and the issue named turns it into a check. The paths:

-   **boot exit N**: every boot of every deployment stops on a violation, over the whole composed tree.
-   **offline gate (framework)** / **offline gate (tree)**: the `check-*.mjs` named runs on every boot of a development instance. The tester's selftest `tester@dev/offline-gates` runs every `check-*.mjs` through `offline-gates.mjs --framework` (§ Developer Tooling) and fails, naming each red gate, when one is red or cannot vet. A failed boot selftest is refused by `verify.sh` full mode, and devpanel's candidate drive prints it in its check summary. _(framework)_ means `@boilerplate` and the collections `@boilerplate/tooling/framework-collections.txt` declares, nothing else: these gates carry framework-owned allow-lists, so an application's own collections are vetted only when the gate is run by hand from the application root, where a ratcheted gate also reads the application's own allow-list (§ Developer Tooling, "Application allow-lists of the ratcheted gates"). _(tree)_ means the whole root, application collections included. None of them is a `checkpoint.sh` gate.
-   **reported, not enforced**: the gate runs on the same path, but it is red on the framework today and listed in the shrink-only `@boilerplate/tooling/offline-gates.known-red.txt`, so while it stays red the selftest only reports it (a SKIP naming it) instead of failing. A listed gate that turns green fails the selftest until its line is removed, and its row returns to **[checked]**.
-   **runtime exit N**: the thread stops when the code runs.

| Rule | Documented in | Enforcement |
| --- | --- | --- |
| Module names are globally unique | § Creating Modules | **[checked: boot exit 72; offline gate (tree) `check-module-names.mjs`]** |
| `module.md` line 1 is `# <name> - <description>` | § module.md content contract | **[checked: offline gate (framework) `check-module-md-headings.mjs`]** |
| The pitfalls heading is exactly `## Pitfalls` | § module.md content contract | **[checked: offline gate (framework) `check-pitfalls-headings.mjs`]** |
| Every module `.mjs` file opens with a `@DOC` comment | § module.md content contract | **[checked: offline gate (framework) `check-doc-coverage.mjs`]** |
| A relative import never leaves its own module, and no import is an absolute path or a `file:` URL, not even into the own module (`.mjs`, `.js`, `.cjs`, `.vue`, `require()`) | § Creating Modules | **[checked: offline gate (framework) `check-relative-imports.mjs`; its shrink-only allow-list is empty since Modularity 15c]** |
| A computed `import()` or `this.import` never leaves its own module | § Creating Modules | **[checked: offline gate (framework) `check-relative-imports.mjs`, its computed scope; shrink-only `check-relative-imports.computed.allow.txt` (72 frozen on 2026-11-13); an unresolvable site is unvetted unless reviewed with `// @import-reviewed <reason>`]** |
| `include/` is private to its module | § Includes | **[checked: offline gate (framework) `check-include-imports.mjs`, shrink-only allow-list; Modularity 02]** — its relative cross-module form also fails `check-relative-imports.mjs` |
| No bare cross-module `ß.run/fun/store/rpc.X` consumer, no module cycle | § the pyramid | **[checked: boot exit 109 (namespace-scan); offline gate (tree) `check-namespace-scan.mjs`]** |
| No module cycle among frontend `@/<module>/` imports (`.vue`, `.mjs`) | § the pyramid; `@database-modules/database-document-view/module.md` (review targets are registered) | **[checked: offline gate (framework) `check-vue-import-cycles.mjs`]** — a generated build-root barrel (`@/<name>-components.mjs`) is no edge, so a lower module reaches higher ones by registration |
| Every module reached with `ingress` is first reached during boot | § ingress, impose and import | **[checked: offline gate (tree) `check-ingress-at-boot.mjs`]** |
| A module calling a service factory imposes it | § the pyramid, § ingress, impose and import | **[checked: offline gate (framework) `check-service-factory-imposes.mjs`, shrink-only allow-list, empty; Modularity 18]** |
| An application's modules call and impose only factories a loaded module defines | § Developer Tooling | **[checked: offline gate (tree) `check-factory-closure.mjs`]** — over the composed application, its own modules included |
| Raw `ß.db` and the MongoDB driver only in allow-listed modules; a restricted namespace named only by its owner | `@database-modules/db/module.md` (Restricted namespaces) | **[checked: offline gate (framework) `check-raw-driver-access.mjs`, shrink-only allow-list]** — accident-grade: computed names and reflection are invisible |
| Every UI channel handler and Fox action has an assistant path (a declared command or an `@parity` aid/crud route) or a declared `ui-only` / `fox-only` exception | `@boilerplate/tooling/documentation.md` (check-aid-parity.mjs) | **[checked: offline gate (framework) `check-aid-parity.mjs`, shrink-only allow-list]** — accident-grade: a `channel/` directory, a registration inside `include/` and reflection are invisible |
| A wired file reads its module's `include/` as `this.x`, not by `../include/` | § Includes | **[checked: offline gate `check-include-climbs.mjs`, application modules included; the files of 2026-12-26 are frozen]** |
| Every document read decision asks the read gate `Collection.readScope`; nothing else evaluates the Read/Reference scope | `@database-modules/documentation.md` (Permission Enforcement) | **[checked: offline gate (framework) `check-read-scope.mjs`, no framework allow-list]** — accident-grade: a scope method handed on by reference and reflection are invisible |
| No optional dependencies: no branch on whether another module or a factory is present, no conditional impose | § Developer Tooling | **[checked: offline gate (framework) `check-optional-dependencies.mjs`, shrink-only allow-list]** |
| `this.impose(v)` with `v` undefined stops the boot of the thread | § ingress, impose and import | **[checked: runtime exit 107]** |
| No module relation appears after boot | § ingress, impose and import | **[checked: runtime, the call throws]** |
| Every called hook has a handler and every handler is called | `@boilerplate-loaders/hooks/module.md` | **[checked: offline gate (framework) `check-hook-declarations.mjs`]** |
| Two hook handlers claim one explicit index | `@boilerplate-loaders/hooks/module.md` | **[checked: boot exit 34]** |
| A same-name hook file does not silently replace another | `@boilerplate-loaders/hooks/module.md` (Pitfalls) | **[checked: boot exit 34; offline gate (framework) `check-hook-replacements.mjs`; Modularity 11]** |
| A `fun/` export is synchronous | `@boilerplate-loaders/documentation.md` | **[checked: offline gate (framework) `check-fun-purity.mjs`; Modularity 09]** — at load an async default is only error-logged and not registered |
| A `fun/` file imports no filesystem, process, network or database module | `@boilerplate-loaders/documentation.md` | **[checked: offline gate (framework) `check-fun-purity.mjs`, reviewed `ALLOW` entries; `lint.sh` (`no-restricted-imports`) in devpanel's candidate drive lint step over the framework collections; Modularity 09]** |
| A `fun/` function keeps no state | `@boilerplate-loaders/documentation.md` | **[checked: offline gate (framework) `check-fun-purity.mjs`, reviewed `ALLOW` memo entries for speed-only caches]** — a write to a file-level binding from a function; aliases, `this` and globals are not followed |
| A module entrypoint (`module.mjs`, `module@<suffix>.mjs`) stays within 250 lines | § Includes, project conventions | **[checked: offline gate (framework) `check-module-entrypoint-lines.mjs`; Modularity 10]** |
| Every other file stays within 250 lines | project conventions | **[convention; Modularity 17]** — split in batches by `@boilerplate/documentation/modularity-17-split-plan.md` |
| A module directory is a known loader or pattern directory | `@boilerplate-loaders/documentation.md` (Every module directory is wired) | **[checked: offline gate (framework) `check-module-dirs.mjs`, the framework's reviewed allow-list; Modularity 12]** — the application-root allow-list applies when the gate runs by hand from the application root; at boot an unknown directory is silently ignored |
| A `run/` or `store/` named export is a function | `@boilerplate-loaders/documentation.md` (Directory Contracts) | **[checked: offline gate (framework) `check-run-store-exports.mjs`]** — at load a non-function named export is only error-logged and dropped |
| A selftest file exports one async default | `@boilerplate-loaders/selftest/module.md` | **[checked: offline gate (framework) `check-selftest-exports.mjs`; Modularity 13]** — at load a non-function default is only error-logged and skipped |
| A selftest that holds a replaced `globalThis.ß` across an `await` declares `serial` | `@boilerplate-loaders/selftest/module.md` (`serial`) | **[checked: offline gate (framework) `check-selftest-global-swap.mjs`, shrink-only allow-list]** — in-process code only; other globals and `ß.*` members stay **[convention]** |
| No `selftest/` (or other loader-wired directory: `fun/`, `run/`, `store/`, `hooks/`, `rpc/`, `aid/`, `documents/`, with any `@<suffix>`) in a module of `@boilerplate-loaders` or of a `-general` collection | `@boilerplate-loaders/documentation.md` (Loader Execution Order) | **[checked: offline gate (framework) `check-loader-selftest-dirs.mjs`; Modularity 14]** — these collections load before the selftest loader registers, so at boot such a directory is silently ignored; the deployment selftest `tester@dev/loader-selftest-placement` checks the same rule |
| Which directory new behaviour goes into | `@boilerplate-loaders/documentation.md` (Decision Guide) | **[convention]** — a judgement, no check planned |
| No in-process unload | § Restarting a single thread | by design: the thread is the unit of reversal |

## Boot order

What happens between the launcher and a thread that reports ready, in order. Everything a module author relies on about timing is here; the sections it names hold the detail.

**The master** (`starter.sh` → the entry file, e.g. `D250.mjs` → `starter.mjs`):

1. The run mode is captured from the unit's `NODE_ENV` before any entry file runs (`core/unit-mode.mjs`; § Run mode).
2. Thread discovery: every module's `threads.mjs` (and `listeners.mjs` for listeners that are not threads) is read (`core/thread-discovery.mjs`).
3. Port acquisition: fixed ports are resolved and dynamic ones acquired before the first fork (§ Ports).
4. Forking: each thread is a child process, started in waves; a thread that depends on another is forked when that one has reported ready (§ Thread dependencies).

**Each thread** (`thread.mjs`), strictly in this order:

1. The thread registry and the kernel's own globals are set up (`core/init-threads.mjs`), then `@boilerplate/logging` is loaded by the core loader.
2. **Three waves of collections: `-general`, then `-loaders`, then `-modules`.** Inside a wave the factory (`@`) collections come first, collections and their modules in name order. A wave has two halves:
    - **Scan.** For each module in turn, the manager visits the registered loaders in order, skipping a loader only when its explicit `requiresDirectory` check finds its directory absent. It runs the core loader first (the module's `ß.<name>.mjs` files become globals), then the applicable directory loaders.
    - **Entrypoints.** Only when the whole wave is scanned do its `module.mjs` files run, **all at once** (`Promise.all`): those of every module of the wave, and a module's own variants (`module.mjs`, `module@<thread>.mjs`, `module@<role>.mjs`, `module@dev.mjs` / `module@prod.mjs`) beside each other.
3. Migration modules a deployment has not recorded complete are loaded the same way, after every other module (worker only; `@migration-modules/documentation.md`).
4. **Boot steps** run in ascending sequence order, one after the other (below).
5. The thread is **ready**: `ß.READY` reads true and the `ß.ready` promise resolves (§ Readiness, below).
6. `seal(ß)` soft-locks the namespace: top-level bindings become non-writable; it is not a deep freeze (`core/seal.mjs`).
7. `thread:ready` is sent to the master, which may fork the threads waiting for this one. A task thread then exits 0 unless its definition says `exit: "self"`.

What follows from the waves:

- **The directory loaders are modules of the `-loaders` wave and register in their own `module.mjs`.** So they wire the modules of the `-modules` wave only. A module of `-general` or `-loaders` gets the core loader and nothing else: no `fun/`, `run/`, `hooks/`, `selftest/` (`@boilerplate-loaders/documentation.md`, Loader Execution Order; `config/` is the one exception).
- **During a `module.mjs`, every module of the same wave has been scanned.** Its `this.fun`, `this.run`, `this.store`, `this.rpc`, its hooks and its config are in place, and so are those of every other module. What is NOT in place is another module's `module.mjs` result: they run concurrently, so wiring that needs it belongs in a boot step (§ Load order, and wiring across modules).
- **A `ß.<name>.mjs` file may read another global at load only when that one loaded earlier** (name order within a collection, `-general` before everything). A function body may read any of them.

### Boot steps

Boot steps are registered via `this.bootstep(n).register(fn, options)` and run in ascending sequence order, all inside `ß.context.runAsSystem`. Options: `retry` (`{ count, backoffMs, maxBackoffMs }`, exponential backoff between attempts) and `required: false` (a failing optional step logs and resolves `null` instead of exiting the thread). A step running longer than 60 s logs a warning, and every executed step is appended to `runtime/log/<startdate>/threads/<starter>.<thread>/<attempt>/boot.log` (`elapsedMs`: whole milliseconds on the monotonic clock). Beside it, `boot-phases.log` (`core/boot-phases.mjs`, same line format) records where the boot's time goes: contiguous phases from process start (`process-start-to-init`, `core-setup`, `load-repositories`, `load-collections-{general,loaders,modules}`, `load-deferred-modules`, `to-first-step`, `boot-steps`, `steps-to-ready`, `ready-to-signalled`), the parts of a step that calls `step.mark(part)` (they sum to its `elapsedMs`), and a `ready-send` record per `thread:ready` send (`handedOffMs`: handed to the IPC channel, not received by the master; appended asynchronously, read by `ordinal`).

### Readiness

`ß.READY` is derived, never assigned: true from the end of the boot sequence until the process starts leaving (`core/shutdown.mjs` `defineReadiness`). `ß.ready` is the awaitable form. Three things wait for it:

- **Inbound RPC calls** are buffered until the thread is ready, so a caller never reaches a half-wired handler (`@boilerplate-loaders/rpc/module.md`).
- **Timer hooks** (`second`, `minute`, `hour`, `day`) run nothing while `ß.READY` is false (`@boilerplate-loaders/timers/module.md`).
- **The master**, through `thread:ready`: a thread whose readiness signal cannot be delivered exits non-zero rather than leave its dependents waiting.

A boot that fails exits the thread (§ Threading, the exit-code table); the master's respawn and give-up rules take over (§ Thread Lifecycle).

## File Structure

```
@boilerplate/
├── starter.sh      # Shell entry point, environment setup
├── starter.mjs     # The master: discovery, port plan, supervisor, shutdown
├── thread.mjs      # One thread: kernel globals, the three waves, boot steps, readiness (§ Boot order)
├── core/           # The kernel: module manager, core loader, boot manager, IPC, shutdown, paths, ports
├── logging/        # The ß.<logger>.mjs globals and the one line writer (§ Logging)
├── tooling/        # Offline checks and deployment tools (tooling/documentation.md)
└── documentation/  # Longer descriptions, the changelog
```

The files are not listed here: every `.mjs` file says what it is on its first line, so the current list of any directory is one command. The members of the kernel's components (BootManager, ModuleManager, CoreLoader, the import function) are tabled in `@boilerplate/core/documentation.md`.

```bash
grep -m1 -H "@DOC" @boilerplate/core/*.mjs
```

### Developer Tooling

Framework-owned developer commands live in `@boilerplate/tooling/`. Their reference is `@boilerplate/tooling/documentation.md`: a table "what to run after a change", then one section per tool under its file name (`check-*.mjs`, `offline-gates.mjs`, `lint.sh`, `verify.sh`, `ready.sh`, `reload.sh`, the application allow-lists). The one command that runs every offline check:

```bash
node @boilerplate/tooling/offline-gates.mjs [--framework]
```

### The operator verbs

Commit/source operations run in the authoring checkout. Restart and runtime maintenance commands run only on the selected deployment host. This container must not run framework or application processes; see [deployment environments](documentation/deployment-environments.md).

Application wrappers source `@boilerplate/checkpoint.sh` for versioned snapshots and `@boilerplate/restart.sh` for restart only. Both use the framework operator flow; commits go through `git_commit`, which dereferences the working tree into a temporary snapshot. Never replace that with plain `git add` in an application checkout whose framework collections are symlinks: the committed application must contain the actual framework files.

| Command                               | Stops/starts the app                       | Commits | Publishes                           |
| ------------------------------------- | ------------------------------------------ | ------- | ----------------------------------- |
| `./restart.sh` (deployment host only) | yes                                        | no      | no                                  |
| `./checkpoint.sh [--minor]`           | no                                         | yes     | yes, when an upstream is configured |
| `./commit.sh`, `./push.sh`            | Renamed — hand over to `checkpoint.sh`     |
| `./publish.sh`                        | Retired — exits 1 before changing anything |

`checkpoint.sh` bumps the version, runs `git_commit`, then `git_push_if_needed`: no root escalation, restart or mode change. Without an upstream there is nothing to publish and it still succeeds; a failed push exits non-zero and keeps the commit. `./checkpoint.sh --minor` in the framework checkout steps the minor version and resets the patch (`0.4.354` → `0.5.0`); the next plain checkpoint steps the patch again (`0.5.1`). It does so on an unchanged checkout too, in a commit that holds the version alone (a green full verification marks the verified state even when every delivery was checkpointed before it); a plain checkpoint of an unchanged checkout stays a no-op. An instance (application) checkout refuses `--minor` with exit 1: it has no minor of its own, its version follows the framework. The refusal changes neither the version nor Git and publishes nothing. `--minor` is the only argument; there is no `--major`, and anything else is rejected before the script acts. `restart.sh` independently runs the lifecycle operations. The deploy path calls `@boilerplate/commit.sh` without an argument: commit only, no network.

The framework owns `@boilerplate/version` (for example `0.4.127`); a framework checkout's root `version` aliases that file and a commit increments its patch. Applications store only an integer revision in their own root `version`. An application commit increments that revision and calculates its commit message from the current framework version: `0.4.127:2`, then `0.4.127:3`. The revision counts snapshots within one framework version: when the framework version differs from the one committed in the application's HEAD (`HEAD:@boilerplate/version`), the revision restarts at 1 (`0.4.128:1`). Unchanged snapshots do not increment either version. Legacy application semver files must be migrated explicitly to an integer. D250 migrated to revision `2`. The snapshot records the new framework version before committing a framework change, preserving its root version alias. Application snapshots contain real framework files and an independent integer version file.

**Publishing decides from REFS, not from staging.** `git_commit()` commits and returns; `git_push_if_needed()` publishes whenever the branch is ahead of its configured upstream, whether or not this run created a commit. (They used to be one function, and the push sat inside the "something was staged" branch — so an already-committed tree printed "nothing to commit" and returned without pushing.) Decision, destination and message all derive from the same configured upstream: equal → `already published` (success — publishing is idempotent), behind → `nothing local to publish`, diverged → reconcile manually (exit 1), ahead → push. A failed push is never reported as success. Git executes as codepad with an explicit project context. Root invocations of the entry points drop to codepad before loading the Git library; no root ownership-repair trap or SSH escalation exists. Misowned files require explicit administrator repair.

Restart uses a root-owned, registered service with `User=codepad` and a bounded capability set, driven through per-verb, socket-activated control units: the socket is the operation, root-owned configuration is the target, the client sends nothing, and a root-owned helper answers with one result record. No sudo, no `systemd-run`, no project-owned script runs privileged. See [service control](documentation/service-control.md) for installation, legacy-scope migration and root-SSH revocation acceptance.

`wipe-var.sh` removes only `runtime/index` and `runtime/vue`, under the application ownership lock. Stop the application first. Certificates, logs, reports, operation scratch and unclassified legacy `var/` data are retained. The script validates the project root and rejects symlinked build directories before deletion. `--restart` and `--verify` request a subsequent restart.

**The project-root test is `@boilerplate/project-root.sh`, and it is shared.** The sites pinned by `project-root-marker.mjs` (including `install.sh`, `wipe-var.sh` and the MongoDB maintenance scripts) guard writes into `<project>/mongodb` all source it and call `require_project_root <dir>`; that file carries the whole contract. The marker set is exactly `@boilerplate/version` — present in every deployment shape, read by `starter.sh` (`composed_version`) (the file the unit executes), the Vite build fingerprint, `ß.BUILD_VERSION`, `lib.sh` and `setuplib.sh`. It is a pure existence test: nothing is sourced, executed or read for content. Each site keeps its own refusal first line and adds the detail naming which marker was missing. `wipe-var.sh` also checks application ownership and rejects symlinked build directories before deleting generated output. Two derivations run side by side here and must not be conflated: the helper is located PHYSICALLY (from `BASH_SOURCE`, so a directory merely POINTED AT — `provision.sh /tmp` — never supplies the guard that judges it, and a displaced copy with no helper beside it fails closed on the `source`; a script that already lives inside the candidate root is in that root's trust domain either way, and nothing here is weaker for it), while the directory being JUDGED is the logical two-level climb. A previous version of the condition also demanded a root `restart.sh`; that is an optional operator convenience script the runtime never executes and `setuplib.sh`'s uplink never places, and requiring it refused a legitimate framework-only deployment its database and looped its service. `@system-modules/tester@dev/selftest@worker/project-root-marker.mjs` pins the marker set, the closed list of guard sites, and that nobody keeps a private copy of the decision. Its scan walks the FRAMEWORK's shell — every `*.sh` under an `@*/` collection plus the root `setuplib.sh` — and resolves symlinked entries rather than skipping them, because on an uplinked deployment every `@*/` collection at the root IS a symlink; a deployment's own operator scripts are outside that domain and may require `restart.sh` freely, since they run it.

## Project runtime layout

`runtime/` contains operational artifacts with different lifetimes. It is never a blanket deletion boundary. `ß.RUNTIME` exposes absolute project-local paths through `@boilerplate/core/runtime-paths.mjs`; shell callers source `@boilerplate/runtime.sh`. `ß.CWD` remains the project root. Inherited `VAR` or `LOG` from an editor cannot redirect these paths into another project.

| Directory                           | Contents and lifetime                                                                                 |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `runtime/index`                     | Served frontend builds; rebuilt explicitly                                                            |
| `runtime/vue`                       | Frontend workspace and dependencies; rebuilding may resolve newer packages                            |
| `runtime/log`                       | Retained dated application starts; no automatic expiry                                                |
| `runtime/cert`                      | Retained TLS identity; may link to an intentional shared store                                        |
| `runtime/mongodb`                   | Generated MongoDB configuration/launcher and retained recovery/version markers; never blanket-cleaned |
| `runtime/processes`                 | Application lock, current CLI/IPC sockets, thread registry and Mongo socket                           |
| `runtime/temporary`                 | Operation-owned scratch and regenerable caches; not a blanket cleanup target                          |
| `runtime/application-documentation` | Generated docs, namespace map and generated aid links                                                 |
| `runtime/reports`                   | Standalone reports, exports, screenshots and previous builds                                          |

The launcher allocates `runtime/log/<ISO-UTC-date>-<unique-suffix>/` before services start. It contains project.log, launcher.err, startup metadata, Mongo operational logs, Node diagnostics and the thread registry snapshot. Each fork gets `threads/<starter>.<thread>/<attempt>/` with `.modules`, `.dependencies`, boot.log, boot-phases.log, tests.log, Node diagnostic output and attempt metadata. Full restarts allocate a new run; thread restarts retain the run and allocate another attempt. Runs that started more than one year ago are removed daily (`pruneRuns` in `core/runtime-paths.mjs`, called by `@system-modules/systemlogs`); the current run is never removed. The same daily pass removes the files in the run-less archives `runtime/log/legacy/` and `runtime/log/mongodb-legacy/` last modified more than one year ago (`pruneLegacyLogs`). `current` symlinks are reader conveniences; writers use immutable `ß.RUN_LOG` and `ß.BPLOG`. Verification pins a run, uses current thread attempts, detects changes during its suite and retains invocation output.

Adopt existing builds and certificate storage while the project is stopped:

```bash
bash @boilerplate/tooling/migrate-runtime.sh --dry-run /path/to/project
bash @boilerplate/tooling/migrate-runtime.sh --apply /path/to/project
```

The migration refuses conflicting destinations. Existing certificate storage stays where it is and runtime/cert links to it, preserving external sharing. Legacy `var/project.log` is archived at `runtime/log/legacy/project.log` (removed by the daily log retention once it was last modified more than one year ago); old scratch is preserved at `runtime/temporary/legacy-var-tmp`. Unknown var entries are listed and retained; the empty directory is removed. The legacy runtime alias has been removed; writers use the named `ß.RUNTIME` paths (or `RUNTIME_*` shell variables). Config and accounting ledgers keep their existing authoritative roots. The framework checkout retains root `mongodb/`, `assistant-personality/` and `claude-code/` state until migration. Its root `.gitignore` excludes these paths from Git and the `git_commit` snapshot filter. Keep those exclusions while the folders or their writers remain; do not remove them merely because new installations use the runtime/datastore layout. Personality restore artifacts are retained in `runtime/reports/assistant-personality/`. The datastore preview below separates MongoDB data from runtime state, and adopts maildir and document files.

`wipe-var.sh --verify` explicitly removes only frontend output/dependencies, restarts, checks readiness and boot selftests, and scans the full boot log. Package installation can take several minutes. Standalone runtime fixtures run with `node @boilerplate/tooling/test-runtime.mjs` and are included in worker selftests.

## Project datastore layout

`datastore/` contains authoritative instance data and survives restarts, rebuilds, updates and runtime cleanup. `ß.DATASTORE` comes from `@boilerplate/core/datastore-paths.mjs`; shell callers source `@boilerplate/datastore.sh`.

| Property      | Directory                         |
| ------------- | --------------------------------- |
| maildir       | datastore/maildir                 |
| mongodb       | datastore/mongodb                 |
| mongodbData   | datastore/mongodb/data            |
| documentFiles | datastore/database/document-files |

Only MongoDB's database files live in `datastore/mongodb/data/`. Generated configuration and the shell launcher live in `runtime/mongodb/`, alongside RETAINED recovery/version markers (`DATA_PROVEN`, `SERVER_VERSION`, `INITIALIZING`, `MIGRATION_REQUIRED`, `MIGRATED_FROM_DEFAULT`). Those markers are operational history, not regenerable cache; cleanup must preserve them. Active logs use the dated runtime log, and sockets use `runtime/processes/mongodb/`. Historical logs are retained under `runtime/log/mongodb-legacy/<origin>/` for one year after their last modification (the daily log retention, `pruneLegacyLogs`, then removes them); old process files stay under `runtime/processes/mongodb-legacy/<origin>/`.

The migration supports the old project-root MongoDB directory and both earlier datastore layouts. It leaves data already at the canonical location untouched, backs up every moved entry, preserves recovery markers and refuses conflicting destinations. Document-file logical addresses (`database/<db>/<collection>/<id>/<field>`) and URLs remain stable; server resolvers map them into documentFiles. This changes no collection IDs, schemas or permission decisions. Assistant-personality artifacts use `runtime/reports/assistant-personality/` and are moved separately when upgrading.

Stop the instance before adoption:

```bash
bash @boilerplate/tooling/migrate-datastore.sh --dry-run /path/to/project
bash @boilerplate/tooling/migrate-datastore.sh --apply /path/to/project
```

The script refuses active application/MongoDB/mail writers, conflicts, linked store roots or contents and cross-filesystem moves. It backs up each legacy store under a private `runtime/reports/datastore-migrations/<timestamp>/`, saves a recovery manifest and renames the original directories. A migration-in-progress marker blocks boot until all moves complete. On interruption, inspect that manifest and restore or complete its individual moves while stopped before removing the marker; there is no automatic recovery over partially moved data. Backups are retained. The regular launcher refuses old store roots rather than creating empty replacements. Run isolated regression fixtures with `node @boilerplate/tooling/test-datastore.mjs`.

## Global Namespace (ß)

The framework uses a global `ß` object as namespace. All core functions and module exports are attached here.

### Threading

Threads are defined in `threads.mjs` files within modules. The active set depends on which modules are loaded. To see the current threads at runtime, use `ß.thread.list()` via the CLI.

Threads of a typical deployment — the framework repository itself runs every row below except `landingpage` and `duma`, which need a deployment that loads them:

| Thread        | Module                                           | Lifecycle                   | Purpose                                                                     |
| ------------- | ------------------------------------------------ | --------------------------- | --------------------------------------------------------------------------- |
| `proxy`       | @fastify-modules/proxy                           | essential                   | Reverse proxy, main entry (TLS + only routable port)                        |
| `admin`       | @admin-modules/admin                             | service                     | Admin panel                                                                 |
| `login`       | @login-modules/login                             | service                     | Authentication                                                              |
| `fox`         | @fox-modules/fox                                 | service                     | Mobile field operations                                                     |
| `landingpage` | @boilerplate/install/default-modules/landingpage | service                     | Public landing page                                                         |
| `sensor`      | @sensor-modules/sensor                           | service                     | Sensor data processing                                                      |
| `worker`      | @database-modules/worker                         | service                     | Background processing                                                       |
| `share`       | @database-modules/database-share                 | service                     | Cross-deployment collection sharing                                         |
| `duma`        | D250-modules/duma (D250 only)                    | service                     | Standalone conversation UI                                                  |
| `mcp`         | @system-modules/mcp-thread                       | service                     | MCP server                                                                  |
| `builder`     | @vue-modules/builder                             | task (prod) / service (dev) | Vue/Vite build process; in dev it also hosts the long-lived Vite dev server |
| `doctag`      | @system-modules/documentation                    | task                        | Documentation generation                                                    |
| `tester`      | @system-modules/tester@dev                       | task                        | Dev-only: auto-runs the module selftest suite after boot                    |

#### Peer readiness

The master publishes a readiness snapshot `{ at, ready, running: { thread: forkedAt } }` to every child (`thread:readiness`) whenever a thread is forked, becomes ready or ends (`core/thread-supervisor.mjs`, "Readiness snapshots"). A thread asks for one as soon as its handler is registered in core, so a thread forked late misses nothing. `ß.thread.status(name)` answers `ready`, `starting`, `stopped` or `unknown` from it; `at` and `forkedAt` are `process.hrtime.bigint()` readings, comparable with the thread's own, which lets a sender prove a message older than a target's process (`@database-modules/database`, "Notify policy"). `ß.thread.readyAtFork()` stays the fork-time view the proxy seeds from.

#### Ports — acquired, not declared

Several instances of one application run side by side in one container, so a port literal cannot be a contract. `roles.servers.port` is now a HINT, and the MASTER owns the authoritative map: it acquires every server thread's port before the first fork and hands the whole map to every child in its init payload — at the initial wave, at a crash respawn and at a single-thread restart alike. A `thread:ready` payload carrying a port UPDATES that map (and triggers a `thread:ports` broadcast); it is never its only source, so a proxy restarted by itself comes back with complete routing.

**The rule that decides fixed from dynamic** (`@boilerplate/core/instance.mjs`):

> A listener's port may be acquired dynamically exactly when every client that reaches it lives INSIDE the instance and can therefore be told the port at runtime. A listener with any client outside the instance must keep a port that party can know a priori: fixed, and configurable per instance.

The only in-instance client of a server thread is the reverse proxy. A `roles.servers` thread declaring `tls: false` declares a plaintext listener that outside clients address directly, so it is FIXED. The proxy also reaches such a thread, over `http://localhost:<port>` instead of `https://` (`@fastify-modules/proxy/include/upstream.mjs`), but it is not the thread's only client. That is how the `mcp` thread falls out of the rule rather than out of a list, and how a thread added later is classified without editing anything. Listeners that are not `roles.servers` threads at all (the proxy's own public port, the Vite dev server, `@sensor-modules/minew`'s device-facing TCP gateway) are outside the registry and therefore fixed by construction.

| Listener | Class | Per-instance channel | Default |
| --- | --- | --- | --- |
| public entry, proxy linked | fixed | entry `SERVER_PORT` / env `SERVER_PORT` → `ß.PUBLIC_PORT` | 443 |
| `roles.servers` thread, TLS, **proxy linked** | dynamic | — (hint = its `threads.mjs` literal) | today's number |
| `roles.servers` thread, TLS, **no proxy** | fixed — it IS the public entry | entry / env `SERVER_PORT`, else `PORT_<THREAD>` | its literal, and `ß.PUBLIC_PORT` follows it |
| `roles.servers` thread, `tls: false` | fixed | entry / env `PORT_<THREAD>` | its literal |
| Vite dev server | fixed | entry `VITE_PORT` / env `VITE_PORT` → `ß.VITE_PORT` | 9000 |
| any other direct-client listener | fixed | entry / env `PORT_<NAME>`, over the module's `listeners.mjs` | what that module declares |

**A listener the registry cannot see declares itself to the master.** A module states the port such a listener will ACTUALLY bind in a module-root `listeners.mjs`, which the master evaluates in the same scan as `threads.mjs`, before it allocates anything:

```js
export default function ({ config, env, cfg }) {   // no ß: this runs in the master
    return { minew: { port: <the port this listener will bind> } };
}
```

`PORT_<NAME>` (entry config > environment) overrides the declaration; the result is owned (`portOwners()`), reserved, and shipped to every thread in the init payload. The listener binds THAT value — `ß.thread.listenerPort(name, declared)` — so the port the master reserved and the port the listener takes are one value, resolved once, and a module-configured port (`@sensor-modules/minew`'s gateway reads `<ß.CFG>/minew.json`) is no longer invisible to a master that cannot read module configuration. A listener with no declaration and no `PORT_<NAME>` is still invisible and must fail loudly on its own bind.

**The public entry depends on topology.** The reverse proxy is an ordinary module and an application need not link it (codepad serves its own TLS and links none). `@fastify-modules/proxy` declares `publicListener: true`, and that declaration — never a thread name — is what tells the master the public port has an owner. With no proxy nothing fronts the application's https threads, so they are reached from outside, are **fixed** for the same reason a `tls: false` thread is, and the single https thread becomes the public entry: it keeps its own declared port and `ß.PUBLIC_PORT` follows IT. Reserving 443 unconditionally used to strand it — the port was held for a listener that would never bind, the thread was refused its own declared port ("declared port 443 is reserved for public") and silently relocated to a kernel port, leaving the site unreachable at its own address with no error anywhere. An explicitly DECLARED `SERVER_PORT` still outranks the thread's literal; the 443 default is a fallback, not a declaration, and `declaredPublicPort()` keeps the two apart. Several https threads with no proxy cannot yield one public entry: the master says so, and fails outright if a `SERVER_PORT` was declared that no listener can own.

**Acquisition.** A dynamic thread's declared port is probed first, so a single instance keeps exactly today's numbers; only a taken hint falls back to a kernel-assigned port. Every probe socket is held for the whole batch, so two threads declaring the same number cannot both receive it. Reserved ports — the public port, the Vite port, every fixed listener's port and every declared hint — are excluded from the dynamic pool BEFORE any backend binds, not checked afterwards, and that exclusion gates BOTH allocation paths: a hint whose port belongs to another listener (`portOwners()`) is not probed at all, it goes straight to a kernel port. The bind site re-acquires once more if a co-hosted instance took the port between the master's probe and the bind, and publishes the actual port through `ß.thread.setPort()`.

Read a live port with `ß.thread.port(name)` (no clone — safe on hot paths) and the classification with `ß.thread.portClass(name)`. `runtime/processes/threads.list` carries the ACTUAL ports, rewritten whenever one changes.

#### Run mode — a property of the instance

`NODE_ENV` as declared by whatever STARTED the instance (the systemd unit's `Environment=NODE_ENV=`, written by `@boilerplate/install.sh`'s `node_env` parameter) is the SOLE authority. `@boilerplate/unit-mode.sh` captures it into `BP_UNIT_MODE` **before** `.env` is sourced and re-asserts it after — in a shell FUNCTION, which a `set -a` assignment cannot overwrite — so neither a `NODE_ENV` nor a `BP_UNIT_MODE` line in `.env` can re-mode the instance. Every framework script that sources `.env` ahead of node brackets it that way (`@boilerplate/starter.sh`, and `@boilerplate/push.sh` / `publish.sh`, which run first on the `./restart.sh` path), so the mode does not depend on how the instance was started. `@boilerplate/core/unit-mode.mjs` freezes it in module-lexical state at its own evaluation — which ESM guarantees precedes every statement of the entry file. An entry assigning `process.env.NODE_ENV` (every live entry does) or a `PROD`/`DEV`/`MODE` key in `boilerplate({...})` is therefore IGNORED — stripped at both assign sites, never fatal. Absent or unrecognised resolves to `development`, as always.

#### Thread Lifecycle

Each thread has a `lifecycle` property that controls restart behavior on crash:

| Lifecycle | On crash | On clean exit | Default |
| --- | --- | --- | --- |
| `essential` | Notify all threads, shut down entire system | Warning | No |
| `service` | Master respawns with exponential backoff (1s → 2s → 4s → 8s → 16s → 30s cap; resets at 5 min uptime; gives up after 5 fast crashes) | Logged | **Yes** |
| `task` | Thread stays down (tasks are expected to complete) | Logged as completed | No |

-   **`essential`** — System depends on this thread irrecoverably (e.g. the proxy thread owns TLS and the only routable port). Any crash immediately shuts down all threads; systemd is expected to restart the whole application. Use sparingly — almost nothing else warrants this label, because a single bug becomes a system-wide outage.
-   **`service`** — Normal long-running thread. The master respawns it on crash. A single bug here takes only that feature offline; siblings keep serving users. After 5 consecutive fast crashes the master cascades and lets dependents stop waiting, and records the give-up in the run's `gave-up.<pid>.list`, where `ready.sh` and `verify.sh` stop on it; the operator must intervene.
-   **`task`** — Runs to completion. A task's work is its boot sequence: once it signals `thread:ready` the framework **exits the process with code 0** (`thread.mjs`), awaiting the promise-backed IPC send first so the exit can never race the master's dependency handling. A task whose real work happens _after_ ready (e.g. the tester orchestrating the selftest suite) declares `exit: "self"` in its thread definition and owns its own exit. Non-gating tail work (diagnostics that must not delay `thread:ready`) subscribes to the `taskExit` hook (`hooks/taskExit@<thread>.mjs`): the framework awaits `ß.hooks.taskExit()` after ready, before the exit. Clean exit (code 0) is expected and normal; crash-before-ready is reported and cascaded to dependents (e.g. builder failing leaves doctag stranded — by design). A task whose work ended in a failure it has already reported exits with `ß.thread.EXIT_CODES.TASK_FAILED` (84; the tester after a red run). The master logs `# <thread> [task] finished with failure (code 84)` and reports no crash to the other threads (they only get the exit notice every exit gives, below). It is not a crash, though exiting so before ready still cascades. From a `service` or `essential` thread the same number is a crash. Restarting a completed task (`runtime/processes/cli/<starter>.<thread> restart <task>`) re-runs it.

-   **`manual`** — Never started at boot; started and stopped on demand (`ß.thread.start(name, args)`, `ß.thread.stop(name)`), never respawned, and its end never stops the application. `args` arrive in the thread as `ß.THREAD_ARGS`. Two manual-thread contracts, checked by the master at boot (`core/thread-discovery.mjs`):
    -   **`boundTo: "<manual thread>"`** makes it one session with that owner: it is not launched while the owner has no process, and whenever the owner's process ends (stop, crash, restart) the master stops it (`core/thread-supervisor.mjs`, "Bound threads").
    -   **`persona: "launch"`** makes it a role-less thread that, in its own process only, takes the roles and the `@<thread>` files of the build thread named by `ß.THREAD_ARGS.persona`, keeping its own `ß.THREAD`, on a loopback port (`core/thread-persona.mjs`). Code that means "the application thread I serve" reads `ß.thread.persona()` (thread-access, the session cookie domain, the index title); code that means "this process" keeps `ß.THREAD`. A persona thread runs no timer hooks. `ß.thread.overlay()` is the source overlay it was launched with, read by loaders that support one (channelio's handlers). `ß.thread.source()` is the source root it was launched with (`ß.THREAD_ARGS.source`), or null: its application collections then load from that root (loaders, `this.import`, `../include/` imports, overlay and apply copies), their package imports resolve from the same relative path in the repository that deploys their collection, and the `@` collections, the core and the master's discovery stay deployed. Unusual roots are refused at launch with the path named (`core/source-root.mjs`): a path or collection name outside `A-Z a-z 0-9 . _ - @ /`, inside `runtime/temporary/hmr`, not holding exactly the deployment's application collections, holding a collection deployed in more than one repository, or holding a symlink or `node_modules` (a symlink in the launch overlay too). The vite-hmr session, given `source`, passes it to its backend and refuses the start when the root equals, contains or lies inside an entry of the allow list it builds for Vite (`@vue-modules/vite-hmr` include/prepare.mjs `refuseSourceOverlap`). With `ß.THREAD_ARGS.generation === true` the root is a staged backend source generation and is refused unless it holds the completion marker (`GENERATION_MARKER`, `.complete`), which the vite-hmr staging writes last, and is the slot its session's pointer file `current` (beside the slot folders) names; the staging runs the same validation through `ß.THREAD_PERSONA.prepareSource` before it marks a generation. Without a source argument none of this runs. @vue-modules/vite-hmr's session backend is the one user.

**Who reports a crash.** Any other non-zero exit, a signal included, is a crash, and the master reports it, because it sees every exit, also the ones nobody logged (SIGKILL, OOM):

-   The master writes the one error-level line, in red: `# <thread> [<lifecycle>] crashed (code <c>, signal <s>) — remaining threads continue`.
-   The crashing thread's own report (`Đ`, an uncaught error) comes on top, when it managed to write one.
-   Every surviving thread receives `thread:crashed` and logs `Thread <thread> [<lifecycle>] has crashed (…)` at notice, in yellow. An `essential` crash stays red on every receiver, as `CRITICAL:`.
-   The master has no devpanel reporter, so one survivor (the first ready non-task thread, otherwise the first reachable one) marks its notice, and that one becomes the fault record (`@system-modules/devpanel-reporter/module.md`). The record is at most once: it is lost when no thread survives or the chosen one dies first. The red line and `verify.sh`'s `CRASH_PATTERN` do not depend on it.

**Every exit, crash or not,** also reaches each surviving thread as `thread:process-exited` `{ thread, pid, code, signal, exitedAt }`, without a log line. Its one handler is the RPC loader, which rejects the calls still pending on that process at once with `RPC_TARGET_EXITED` instead of letting them run to their deadline (`@boilerplate-loaders/rpc/module.md`, Target exit).

Set lifecycle in `threads.mjs`:

```javascript
export default function () {
    return {
        mythread: {
            lifecycle: "essential", // or "service" (default), "task"
            dependency: "proxy",    // optional: thread name or array — forked only when these are ready
            logging_prefix: "Ⓜ",
            roles: { ... },
        },
    };
}
```

`logging_prefix` is the glyph every line from that thread is stamped with, and it must be **unique across all threads** — two threads sharing one makes every line either of them writes unattributable. Write the literal glyph, never a `\uXXXX` escape: the escape form hides a duplicate from grep, which is how `duma` and `doctag` both ran as `Ⓓ` unnoticed. In use today: `Ⓐ` admin, `Ⓑ` builder, `Ⓓ` doctag, `Ⓕ` fox, `Ⓚ` share, `Ⓛ` login, `Ⓜ` mcp, `Ⓟ` landingpage, `Ⓡ` proxy, `Ⓢ` sensor, `Ⓣ` tester, `Ⓤ` duma, `Ⓦ` worker, `Ⓧ` vite-hmr-backend, `Ⓨ` vite-hmr. Applications add their own threads' glyphs, and a framework thread must not take one of those either (an application may claim, for example, `Ⓗ`, `Ⓞ`, `Ⓥ`). `@system-modules/cli/selftest/thread-logging-prefix.mjs` fails the suite on a collision or a missing prefix.

#### Shutdown (audit 204)

Every thread owns a shutdown coordinator (`core/shutdown.mjs`, `ß.shutdown`) with a monotonic state — `running → leaving → draining → closing → exited` — and ONE absolute deadline (`core/shutdown-timing.sh`: a 4 s thread budget under the master's 5 s SIGKILL floor; the launcher waits 8 s, then 3 s for orphaned children). Every exit path goes through it: the master's `exit` IPC command, SIGTERM/SIGUSR1, a lost master IPC channel (exit 1), and a task thread's completion. Crash exits (110/111, essential-thread failure) stay immediate by design.

-   **Leaving** withdraws readiness. `ß.READY` is a read-only accessor derived from the state (`core/shutdown.mjs` `defineReadiness`): true only after boot completion while the coordinator is `running`, so it is false during startup and from the moment leaving begins. Nothing assigns it, and it cannot be assigned: the post-boot seal locks data properties, and a runtime write made every shutdown log `onLeaving failed: Cannot assign to read only property 'READY'`.
-   **Admission** stops new work: the HTTP listener closes and idle keep-alive connections are dropped, socket.io refuses new handshakes, timer hooks schedule no further ticks, device listeners stop accepting.
-   **Drain** lets admitted work finish while RPC replies and database connections stay available: in-flight HTTP responses complete (what is left at the deadline is closed); socket.io operations admitted before leaving run to completion while new ones — from existing connections too — are refused with an error frame and a callback error (`SERVER_SHUTTING_DOWN`); inbound RPC work is counted continuously and served until the process is QUIET (no inbound call running, no outbound call pending) or the deadline; then the admission CUTOFF refuses later arrivals with `RPC_TARGET_LEAVING` while the transports stay open for a short linger so stragglers receive that reply.
-   **Close** closes the dependencies: RPC transports (after flushing every outstanding reply), the database client, socket.io clients.

Handlers come from `hooks/shutdownAdmission|shutdownDrain|shutdownClose` files (module context bound) and from `ß.shutdown.register(phase, name, fn)` for code outside modules (loaders, core). Within a phase every handler STARTS TOGETHER and receives `{ phase, remainingMs(), deadlineAt }`; a stuck handler consumes only its own wait, is named as abandoned at its phase deadline, and never prevents its siblings or later phases; failures are captured individually. Duplicate requests coalesce on the first code and reason; a signal during a shutdown forces the exit. A forced-exit timer at the deadline plus a small grace guarantees the exit.

**Phase budgets.** The one deadline is split so that no phase can starve the next:

-   **Close's guaranteed share.** Admission and drain share a phase deadline `BP_SHUTDOWN_CLOSE_RESERVE_MS` (1 s of the 4 s; a coordinator built with another budget scales it proportionally, never below 1 ms, and an explicit `closeReserveMs` that is not a positive share of the budget — zero, negative, non-finite, or the whole budget — is refused at construction with a `RangeError`, never clamped) before the overall deadline; close's phase deadline is the overall one. The coordinator stops waiting for drain handlers at the drain deadline whatever they do, so close's PHASE WINDOW is always about its reserve plus whatever drain left unused. A close HANDLER's usable time is that window minus the settle margin below — at the defaults, after a drain that used its whole share, about 1000 − 50 = 950 ms, not the full reserve. The one thing no timer bounds is a handler that blocks the event loop synchronously.
-   **A handler's budget ends before its phase.** When a phase starts, its window is `phase deadline − now` and its settle margin `min(50 ms, window / 4)`; handlers receive `deadlineAt = phase deadline − margin`, and `remainingMs()` counts down to it. Every linger, poll and timeout a participant runs must end by `deadlineAt` (RPC's 500 ms cutoff linger is `min(500 ms, rest of the budget)`, its polls and the socket.io and transport polls sleep at most until it). A participant that honours its budget has resolved before the coordinator's phase timer fires, so an idle shutdown writes no abandonment line.
-   **Abandonment is logged by its cause.** A handler that resolves with `{ pending: [items] }` names the work IT cut off at its own deadline — expected under a bounded shutdown — and the coordinator writes one notice: `shutdown: <phase>: <participant> left unfinished work at its deadline: <items>` (RPC names each procedure: `inbound from <thread>: <module/loader/file> (running N ms)`, `outbound to <thread>: …`). A handler still running at its PHASE deadline broke its budget: `shutdown: <phase> phase reached the deadline; abandoned: <name> (did not resolve within its budget)` at error level, because that is a defect of the participant.

**Shutdown interruptions.** A participant that closes a resource may register a classifier for the errors its own close causes in work still running: `ß.shutdown.classifyInterruption(name, predicate)` (`core/shutdown-interruptions.mjs`). `ß.shutdown.interruption(err)` answers `null` while the coordinator is `running` and for errors no classifier claims, otherwise `"<name>: <ErrorName>: <message>"`; a classifier that throws claims nothing. The question may also be the text of a red log line (then the answer is `"<name>: <text>"`): a predicate that does not recognise text answers false for a string. The fault sinks ask it first (`@boilerplate-general/debug-logging`, `include/shutdown-interruption.mjs`): `đ` writes one notice `shutdown interruption (đ): …` instead of its box, the unhandled-rejection trap does the same instead of exit 110 (`ß.unhandledRejection.classify` kind `shutdown-interruption`), and `Đ` writes the notice and exits through `ß.shutdown.force()` with the requested code instead of 101; none of them reaches a fault listener, so the devpanel reporter records nothing. The red loggers `err`, `error` and `try` ask too, with every object argument and then the line's text, since a caught error is usually re-logged flattened to its message (`logging/include/shutdownInterruption.mjs`): a claimed line is one notice `shutdown interruption (err|error|try): …` and reaches no red-line extender. db registers the one classifier today: the driver's closed-client errors, by class or by message (also inside a re-logged text), only after db's own close started (`@database-modules/db/module.md`). Everything else, Mongo errors outside that window included, logs exactly as before.

**Stopped during boot.** A thread asked to stop before its boot completed is not a crash. Its leaving line says `shutdown: leaving (<reason>; stopped during boot)`; a boot that finishes after shutdown began does not signal ready; a boot that FAILS after shutdown began (a closed client, a closed channel) logs `stopped during boot (shutdown: <reason>): <message>` as a notice and leaves the exit to the coordinator (`core/child-process-ipc.mjs` `initFailureOutcome`) instead of `đ` and exit 1. The boot manager applies the same rule to a required boot step (`core/boot-manager.mjs`): a failure after shutdown began is that notice instead of the red `ERROR in BootManager.bootSequence()` line and exit 1, its boot.log record carries `interrupted: true`, no further step runs, and the thread does not signal ready. On the master, a non-zero thread exit while the master itself is shutting down is logged uncoloured as `<thread> [<lifecycle>] stopped during boot (code N, …)` (never signalled ready) or `exited with code N … during shutdown`, without `thread:crashed`. The thread of an intentional restart (`ß.thread.restart`, CLI `restart`) is asked to exit in the same way: its non-zero exit is logged `… during restart`, and when it had to be SIGKILLed at the kill floor the master's one red line says so (`# <thread> did not exit within <N>ms for restart — sending SIGKILL`). An exit the master did not ask for is still the red crash line.

**What is NOT promised.** Work admitted on another thread that still depends on this thread after its close phase is interrupted — its RPC call is refused. A multi-step save is not made atomic by shutdown; the drain only gives it the budget to finish. Detached work (a timed-out aid still running) is not waited for. Module-level signal handlers are retired: cleanup belongs to the phases.

The launcher (`starter.sh`, `core/shutdown-runtime.sh`) owns processes through two authoritative boundaries, never a one-time poll: each master is launched with `setsid` and leads its own process group, so every thread it forked stays enumerable even after the master died; and the master registers each forked thread at fork time — pid plus kernel start time — in `runtime/processes/owned/<pid>.json` (`core/process-registry.mjs`), so a thread orphaned by a master that forked and exited between two looks is still owned, and an entry whose pid now belongs to another process is recognised as stale and ignored. It sends TERM once to each master, waits for them to leave on their own, SIGKILLs what is left, CONFIRMS within a bound, and reaps only a master already confirmed exited — never waiting on a process that may sit in uninterruptible I/O; orphaned threads get a grace, a KILL and a bounded confirmation. Only when nothing owned is alive (a zombie is not alive) does it stop MongoDB — threads drain their writes against a database that is still up. When termination cannot be confirmed within the bound the launcher leaves MongoDB running and exits non-zero: an unconfirmed Node process may still be writing. The unit's `KillMode=mixed` is what makes the launcher the only sender: systemd signals the launcher alone, and the launcher waits for the log `tee` before it exits (`@boilerplate/documentation/service-control.md`, § Stopping goes through the launcher alone). The launcher waits for its masters in exit order (`core/launcher-exit.sh`: `bp_wait_masters`, `wait -n`, bash 5.1 or newer, checked at start). A master that exits with a no-restart code (§ Exit codes) ends the wait at once, and the other masters get their one TERM and stop gracefully. The launcher then exits with that code even when cleanup fails (the failure is still logged), so the unit's `RestartPreventExitStatus=` holds. Every other status keeps the rules above. Offline matrix: `bash @boilerplate/tooling/test-launcher-exit.sh`. Pinned by `tester@dev/selftest@worker/shutdown-coordinator.mjs` (pure, phase budgets, abandonment levels and interruptions included), `shutdown-during-boot.mjs` (stopped during boot on the master and the thread side), `boot-interrupted-by-shutdown.mjs` (a required boot step failing after shutdown began, in a child harness, against its running control), `@database-modules/db/selftest@worker/shutdown-interruption.mjs` (the closed-client classifier against the installed driver), `shutdown-child.mjs` (disposable child processes: an admitted request completing through an RPC-like peer and a disposable mongod, a stuck admission handler, duplicate requests, a forcing signal, and the PRODUCTION RPC protocol in two children — calls admitted before and during the drain complete, a call after the cutoff is refused with `RPC_TARGET_LEAVING`, every reply is flushed before the transports close, and an idle child at a 300 ms budget — below the 500 ms linger — logging no abandonment), `@fastify-modules/socketio/selftest@worker/shutdown-gate.mjs` (an existing connection's operation refused after leaving, admitted ones drained) and `shutdown-runtime.mjs` (launcher ordering with sleep processes in real process groups: late-created and grandchild descendants, a zombie, a thread orphaned by a master that exited before the launcher looked, a registry-only orphan, a stale registry entry left untouched, and failed termination of an actual child returning non-zero within the bound with MongoDB preserved, and a no-restart code kept through a failed `mongodb_stop` and unconfirmed termination).

#### Stopping the whole application

`ß.thread.stopApplication(code, reason)` asks the master to stop the WHOLE application with a no-restart exit code (`ß.thread.EXIT_CODES`, from `core/exit-codes.sh`). The master accepts only those codes, with a reason (`core/exit-codes.mjs` `applicationStopRequest`). It logs `# application stop requested by <thread>: <reason> (exit <code>)` and runs its ordinary graceful shutdown. Exiting one thread is not a stop: a `service` thread is respawned. Used by `@database-modules/database-backup`.

#### Exit codes

Process exit codes with a documented meaning, so a new one can be checked against them:

| Exit | Raised by | Meaning |
| --- | --- | --- |
| `1` | thread | a boot that failed: a throwing `module.mjs` or boot step, or a boot step registered wrongly (`core/child-process-ipc.mjs`, `core/boot-manager.mjs`) |
| `13` | import | a module file could not be imported (`core/import.mjs`) |
| `34` | module manager | two hook handlers claim one explicit index, or a same-name hook file replaces another |
| `50` | core loader | a `ß.<name>.mjs` file has no default export (`core/core-loader.mjs`) |
| `72` | module manager | a module name is taken twice |
| `83` | master, at a thread's `ß.thread.stopApplication` | a failed database backup (`@database-modules/database-backup`): **no restart** (`RestartPreventExitStatus=`, `core/exit-codes.sh`) |
| `84` | task thread | `ß.thread.EXIT_CODES.TASK_FAILED`: a failure verdict the task has already reported (the tester after a red run); not a crash (§ Thread Lifecycle) |
| `101` | `Đ` | code reported an error it cannot continue past (`debug-logging/ß.detonator.mjs`) |
| `107` | module manager | `this.impose(v)` with `v` undefined, during boot |
| `108` | module manager | `this.ingress()` names an unknown module, during boot; also an undefined imposition before `debug-logging` has loaded |
| `109` | namespace scan | degraded scan integrity, a bare cross-module consumer or a module cycle |
| `110` | process configuration | an unhandled promise rejection during bootstrap |
| `111` | process configuration | an uncaught exception |
| `143` / `130` | launcher | stopped by SIGTERM / SIGINT |

The no-restart set lives in `core/exit-codes.sh`. The launcher sources it, and `core/exit-codes.mjs` parses it for the unit renderer and the master. `84` is defined there too but stays outside that set: it is one task's status, so `ß.thread.stopApplication` refuses it.

#### Thread dependencies (boot waves)

A thread definition may declare a `dependency` property (a thread name or an array of names). The master forks threads in **waves**: a thread is forked only after every one of its dependencies has signalled `thread:ready` over IPC. The starter validates the dependency graph at startup — an unknown dependency target or a circular dependency (detected with Kahn's algorithm) is fatal. If a dependency exits before ever signalling ready, its not-yet-started dependents are abandoned (the failure cascades) and reported once; a boot-progress monitor periodically logs `# Waiting for dependencies: ...` for threads still blocked.

#### Restarting a single thread

`ß.thread.restart(name = ß.THREAD)` asks the master process to respawn a thread: the phased shutdown below (SIGKILL after the master's floor if stuck), immediate re-fork, no crash backoff, no essential-shutdown cascade. From the terminal:

```bash
runtime/processes/cli/<starter>.<thread> restart           # respawn that thread
runtime/processes/cli/<starter>.<thread> restart <other>   # respawn another thread by name
```

The fresh fork re-imports all module code from disk, so this is the fast way to load single-thread code changes — seconds instead of a full `restart.sh`. Restarting a `task` thread (e.g. `builder`) re-runs it, even if it already completed. Changes to the master itself (`starter.mjs`) or to `threads.mjs` definitions still require a full restart.

**No in-process unload, by design.** Nothing loaded into a running thread is ever removed: loaders register module code, hook handlers, globals and boot-step effects, and there is no API that unregisters them. The unit of reversal is the thread: `ß.thread.restart` re-forks it, and the fresh process re-imports every module from disk. Undoing a change to the master or to `threads.mjs` takes a full restart.

Threads can have **roles** (e.g., `servers`, `sensors`) that determine which code loads. Thread-specific code uses `@<threadname>` or `@<threadgroupname>` suffix (e.g., `module@builder.mjs` or `module@servers.mjs`).

The same suffix mechanism also targets the **run mode**: `@dev` / `@prod` gate a file, directory, `module.mjs`, `vue/` directory, or a whole module folder (`<name>@dev`) to development or production. A gated-out module folder does not load at all — the `databases` module reconciles away its declared data footprint on the worker each boot. See "Mode Targeting" in `@boilerplate-loaders/documentation.md`.

### IPC Functions

| Function                                    | Description                       |
| ------------------------------------------- | --------------------------------- |
| `ß.on(command, fn)`                         | Register handler for IPC command  |
| `ß.emit(command, arg)`                      | Send command to all threads       |
| `ß.broadcast(command, arg)`                 | Send to all except current thread |
| `ß.to(thread).emit(command, arg, options?)` | Send to specific thread           |

Every send returns a Promise resolved once the message has been flushed to the master's IPC channel (`process.send` completion callback). Callers may ignore it; await it when the process might exit right after sending.

`ß.to(thread).emit(command, arg, { delivery: "if-running" })` declares a best-effort send: when the target thread is not running, the broker drops it silently instead of logging `IPC dropped`. Use it only where the target's absence is legitimate (e.g. live-rebuild invalidation to threads that preload their state from disk anyway) — an undeclared drop is a defect and fails `verify.sh`.

### Thread Functions

| Function                               | Description                        |
| -------------------------------------- | ---------------------------------- |
| `ß.thread()`                           | Get current thread configuration   |
| `ß.thread(name)`                       | Get specific thread configuration  |
| `ß.thread.list()`                      | List all thread names              |
| `ß.thread.loadTargetDirectories(base)` | Get role-based directories to scan |
| `ß.thread.loadTargetFiles(directory)`  | The `.mjs` files of one such directory, in name order: `{ file, name, suffix, dotted }` |

### Module Functions

| Function | Description |
| --- | --- |
| `ß.module(name)` / `ß.module.name` | Get an inert frozen module **marker** (identity only, no capabilities) — resolve it to a context via `this.ingress(marker)` |
| `ß.modules()` | List all loaded modules |
| `ß.import(path)` | Dynamic ES6 module import |
| `ß.UNIX_SOCKETS` | The Unix socket rule (`core/unix-sockets.mjs`), frozen, published by `thread.mjs` before modules load: module code uses it instead of importing core (§ Developer Tooling, `check-relative-imports.mjs`) |
| `ß.RUNTIME_PATHS`, `ß.DATASTORE_PATHS`, `ß.BACKUP_SPACE`, `ß.MONGODB_CONNECTION` | The same, for `core/runtime-paths.mjs`, `core/datastore-paths.mjs`, `core/backup-space.mjs` and `core/mongodb-connection.mjs` (the instance mongod socket, the credential-bearing connection URL, and the credential file name, user and strict rule `validMongodbCredential`) |
| `ß.COLLECTION_NAMESPACES`, `ß.CONFIG_LOCK` | `core/collection-namespaces.mjs` (a collection's version sidecar, legacy version, selective-query and registry namespace names) and `core/config-lock.mjs` (the config/secrets directory lease every credential writer takes) |
| `ß.PROCESS_REGISTRY`, `ß.PROCESS_CONFIGURATION` | `core/process-registry.mjs` (`processIdentity`, `readStartTime`, the child registry), and the bootstrap rejection handler of `core/process-configuration.mjs` that `ß.unhandledRejection` replaces, with that file's `MODULE_URL` |
| `ß.SHUTDOWN`, `ß.SEAL`, `ß.CHILD_PROCESS_IPC`, `ß.SERVICE_CONTROL` | `core/shutdown.mjs`, `core/seal.mjs`, `core/child-process-ipc.mjs` and `core/service-control.mjs`, for the tester's selftests of them (module code uses `ß.shutdown`, the coordinator instance) |
| `ß.impose(value, …)` | Availability guard: exits (107) if any argument is undefined, returns the first — only the context-bound `this.impose` also records a dependency edge |

### Vue Frontend

-   Components in `<module>/<build>.vue/` directories (e.g., `admin.vue/`, `login.vue/`), `vue/` for all builds
-   Uses Vue 3 Composition API with `<script setup>` for logic, plus a second `<script>` block for route metadata
-   Built with Vite in the `builder` thread, served per-thread based on `roles.servers.build` config
-   Build-time placeholders `#!ß module #!` and `#!ß source #!` identify components for server communication
-   `ComponentHandler` from `@/channelio/ComponentHandler.mjs` is the primary frontend-backend communication layer
-   The framework implements its own form system based on Vuetify in the @vuetiform-modules
-   The vuetify-button-components defines a set of buttons. These have advanced ui features, such as keyboard-only navigation, etc. Prefer these framework components over plain vuetify buttons.

Refer to `@vue-modules/documentation.md` for the full Vue reference, and `@fastify-modules/documentation.md` for the channel system.

### Async Execution Context and Permissions

The framework uses `ß.context` (Node.js `AsyncLocalStorage`) to propagate execution context through async call chains. Database write operations require `ß.context().permissions` to be set.

Two context types:

-   **User context** — carries `permissions`, `groups`, `user_id` from the socket session. Set automatically by channelio for all channel handlers.
-   **System context** — entered via `ß.context.runAsSystem(fn)` and checked via `ß.context.isSystem(ctx)`. The underlying Symbol is closure-private (never exposed on `ß`), so it cannot be forged by user input, database data, or admin-authored vmFunctions. Bypasses all collection-level checks. Used by boot steps and timers; RPC handlers run under **least privilege** and elevate only when they declare `export const system = true` (the system marker is read locally on the receiver and never traverses IPC). See `@boilerplate-loaders/rpc/module.md`.

```javascript
// System operations (boot, timers, RPC)
await ß.context.runAsSystem(async () => {
    await Collection.document(data).save();
});

// A user's own action that needs a deliberate, gated elevation: system authority, but the
// audit stamps (_createdBy / _updatedBy) name the user, not nobody
await ß.context.runAsSystem(async () => await Collection.document(data).save(), { actor: true });

// User operations happen automatically in channelio — permissions come from socket.data
```

See `@boilerplate-general/ambient-context/module.md` for the full context API and `@database-modules/documentation.md` for permission enforcement details.

### Database Access

The database layer is defined in `@database-modules/`. See `@database-modules/documentation.md` for the complete API reference including the three-layer architecture, Collection/Document APIs, query builder, format definitions, and permission enforcement.

Key principle: always use the highest appropriate abstraction layer (`ß.basedata()` > `ß.database()` > `ß.db()`). Never manipulate MongoDB directly when a framework method exists.

## Error Handling

Three severity levels:

| Severity        | Action                                   | Example                                            |
| --------------- | ---------------------------------------- | -------------------------------------------------- |
| **Ignorable**   | Catch silently (`try { ... } catch { }`) | Expected lookup miss, optional feature unavailable |
| **Application** | Log to system logs, continue running     | API call failure, malformed input                  |
| **Critical**    | Log and exit at startup                  | Missing required dependency, database unreachable  |

**Principles:** Keep the application stable — do not exit on minor problems. But fail fast on critical issues — if essential functionality is broken, exit at startup rather than running in a degraded state.

**Debugging:** Use `Ł()` for development logging — it includes stack traces with clickable URL paths. Measure execution times for new code when performance matters.

**In selftests, a failed write names its cause.** Database writes return errors as values, and a test that turns a non-`true` result into `throw new Error("fixture save failed")` discards the one fact the reader needs. Assert writes with `ß.selftest.expectWrite(await Doc.save(), "<what>", { _id: String(Doc()._id), … })`: the failure message carries the returned error value and the identifiers you pass. Contract and examples: `@boilerplate-loaders/selftest/module.md` ("A write's failure keeps its cause"). Mark a verdict test that runs over 30 s with `export const heavy = "<measured time>"` so devpanel's per-issue module run skips it visibly while the full suite still runs it (same file, "`heavy`").

## Pitfalls

### Authority must never be derived from a property the gated party supplies

A gate that consults a value its own subject controls is not a gate. This has recurred across unrelated surfaces: a format template declaring the trust that admits its own callback; an aid supplying the property that puts it on the tool allowlist; a disclosure opt-in the caller can set; a security branch keyed on `ß.DEV`, which is true when `NODE_ENV` is not production. Each reads as a sound check and grants whatever asks.

The framework already has the correct pattern in exactly one place, and it is the one to copy: `ß.context.runAsSystem` keeps its marker Symbol **closure-private** — never exposed on `ß` — precisely so it cannot be forged by user input, database data, or admin-authored vmFunctions (see "Async Execution Context and Permissions"). Authority lives in a closure the caller cannot reach, and membership is an explicit enumeration the candidate cannot edit.

When adding a capability gate, ask: **can the thing being gated change what the gate reads?** If yes, the gate is decorative.

Then check the transitive form, which is the same defect one step out: a value returned by a permitted call can itself be a capability. A MongoDB cursor exposes the raw `MongoClient` through its `client` getter; `Db.collections()` returns native collections with every mutator intact; an `AggregationCursor` accepts an `$out` stage after validation has already passed. A boundary that guards the call but not what the call hands back is escapable.

Two corollaries, both of which have been implemented wrongly here before:

-   **Hiding is not denying.** Removing an entry from a listing denies nothing when the call path resolves a caller-supplied name independently — MCP `tools/call` does exactly that. Deny where the call executes, or do not register the capability at all.
-   **An enumeration of known-bad paths is a denylist, and denylists rot.** If a rule is "sanitize these sinks" or "exempt these callers", the next sink or caller someone adds reopens it. Make the bad case structurally unreachable instead — and prefer bounding an input _before_ it is parsed or materialized, rather than walking it afterwards to measure what it cost.

## Creating Modules

Modules need a good module name, and shall be placed in the right module collection.

**Module names are globally unique across every collection of every repository.** `ModuleContext` is keyed by the module's directory NAME alone (`@boilerplate/core/module-manager.mjs` (`ModuleContext.has`)) — the `@` prefix and the collection name are NOT part of a module's identity, so `@system-modules/mongodb` and `@installation-modules/mongodb` would be one name offered twice. A thread that loads both stops with `process.exit(72)` and a single error line, which means a deployment that does not start at all. Before restarting a tree in which a module was added, moved, renamed or linked in, run:

```bash
node @boilerplate/tooling/check-module-names.mjs             # this project root
node @boilerplate/tooling/check-module-names.mjs <root>...   # every ß.REPOSITORIES entry
```

It needs no running framework — that is the point, because a colliding tree is exactly the tree that cannot boot. Uniqueness is by NAME, including across thread-scoped collections (`hooks@login-modules/` vs `hooks@admin-modules/`): such a pair never co-loads and so never reaches `exit 72`, and the check reports it anyway, saying so in the diagnostic. Run-mode suffixes are part of the name (`x@dev` and `x` are two modules; `x@dev` offered twice is one name that collides in dev and is gated out in prod).

Module collections starting with a `@` character are framework-level module collections, those without the `@` are application-level. Write a `module.md` (see the content contract below). Create the proper `module.mjs` files depending on thread and role targets. The returned object in the `module*.mjs` extends the module context. Add features into folders. Helper code that is private to the module goes in its `include/` directory; any file of the module may import it, no other module may (§ Includes). Checked offline by `node @boilerplate/tooling/check-include-imports.mjs` (§ Developer Tooling); no exception is left (its shrink-only allow-list is empty). **A relative import never leaves its own module** (`<collection>/<module>/`). A `./` or `../` specifier in a module's `.mjs` file resolves inside that module; another module is reached through its wired names (`this.ingress(ß.module.X)`), and `@boilerplate/core` is not exempt. Checked offline by `node @boilerplate/tooling/check-relative-imports.mjs` (§ Developer Tooling); no exception is left (Modularity 15c emptied its shrink-only allow-list). The same holds for a computed `import()` or `this.import`: it reaches only its own module (or `@boilerplate/tooling/`), and one whose module cannot be read statically is unvetted until it is resolvable or reviewed with `// @import-reviewed <reason>`; the same check judges it, against a separate shrink-only list frozen on 2026-11-13. A selftest follows the same rule: it reaches another module's code through its wired names, and a test of another module's internals lives in that module. Sources outside every module (`DEMO.mjs`, `@boilerplate/`) have no module to leave and are not checked. If you need to use functions (procedures) from another module, capture them via `this.ingress(ß.module.X)` (guarded with `this.impose(...)`) and use them locally. Keep modules as independent as possible, but do not reinvent the wheel every time, use existing infrastructure.

### module.md content contract

`module.md` holds **only what code cannot express**. File tables, npm package lists, and the module index are generated by `@system-modules/documentation` from `@DOC` comments and directory conventions — never hand-maintain those. A wrong claim is worse than a missing one (readers, including LLMs, trust docs); a thin true doc beats a rich doubtful one.

-   **First line:** `# <module-name> - <short description>` — this exact shape is parsed by `@system-modules/documentation` (`run/extractDocumentation.mjs`): the text after `-` becomes the module's description line in the generated documentation, and any other heading silently loses it. `<module-name>` is the module's directory name, with or without its `@` suffix (`tester@dev`, or `socketio-demo` for `socketio-demo@dev`); the separator is a plain hyphen between spaces, not an em dash, and the description is not empty. Checked offline by `node @boilerplate/tooling/check-module-md-headings.mjs` (§ Developer Tooling), a missing `module.md` included; no deviation is allow-listed, and `check-module-md-headings.allow.txt` may not grow.
-   **First paragraph:** 1–2 sentences of purpose. The first sentence becomes the module's index entry.
-   **`## Contracts`** _(optional)_ — invariants, guarantees, wire formats, API behavior that is not visible from reading a single file.
-   **`## Pitfalls`** _(optional)_ — sharp edges, ordering constraints, things that fail surprisingly. Always under this exact heading: the repo is grepped for `## Pitfalls` to harvest every landmine at once. Checked offline by `node @boilerplate/tooling/check-pitfalls-headings.mjs` (§ Developer Tooling): `## Pitfall`, `## Pitfalls and limits`, `### Pitfalls` and the like fail.
-   Other sections only for substantial non-generable content (hook contracts, protocol walkthroughs, setup steps).
-   Every `.mjs` file starts with a one-line `// @DOC <what this file does>` comment (excluding `documents/` seeds) — that line feeds the generated file tables and the namespace map. Prefer documenting at the `@DOC` level; it lives in the same diff as the code, so it cannot drift independently. Checked offline by `node @boilerplate/tooling/check-doc-coverage.mjs` (§ Developer Tooling): a module `.mjs` file whose first 3 lines do not open with a comment holding `@DOC` (after a shebang and blank lines, if any) fails it; `@DOC` in code does not count.

Cross-module contracts live in the collection-level `documentation.md` (the canonical home); `module.md` should link there rather than restate. The doctag thread polices the hand-written remainder: `runtime/reports/doc-drift.md` flags module.md files whose git history lags their module's code.

### Skeleton Example

A minimal module with one async procedure:

```
my-modules/
└── my-feature/
    ├── module.md              # Document the module's purpose
    ├── module.mjs             # Module initialization (all threads)
    ├── module@servers.mjs     # Server-thread-specific initialization
    ├── npm.sh                 # Node.js dependencies (optional)
    ├── run/
    │   └── processItem.mjs    # Async business logic
    └── fun/
        └── formatLabel.mjs    # Sync utility
```

**module.mjs** — runs on all threads, returns context extensions:

```javascript
// @DOC My feature module
export default async function () {
    // Declare dependency on database module
    this.impose(ß.database);

    // Import a procedure from another module for local use
    const sendNotification = this.impose(this.ingress(ß.module.notifications).run.send);

    return {
        sendNotification,
    };
}
```

**module@servers.mjs** — only runs on threads with the `servers` role:

```javascript
export default async function () {
    this.notice("My feature loaded on", ß.THREAD);
}
```

**run/processItem.mjs** — an async procedure:

```javascript
export default async function ({ id, data }) {
    const Collection = ß.database().collection("items");
    const Document = Collection.document.id(id);
    await Document.read();
    Document.assign(data);
    await Document.save();
    return { success: true };
}
```

**fun/formatLabel.mjs** — a sync utility:

```javascript
export default function formatLabel(name, prefix) {
    return prefix ? `${prefix}: ${name}` : name;
}
```

### ingress, impose and import

`this.ingress()`, `this.impose()` and `this.import()` serve different purposes:

**`this.ingress(ß.module.X)`** — the cross-module verb. Resolves a module marker (or name) to that module's context (`.run.y` / `.fun.z` / `.database(...)`), records the caller→X dependency edge, and is checked against the pyramid. This is the **only** way to reach another module's surface — the per-module loader namespaces are closed (see "Module Dependency Architecture").

**Run the first ingress of each target module during boot.** Declare the target in a `module*.mjs` that loads wherever the module uses it, or reach it in a `run` registered as a boot step:

```js
// database-view/module.mjs
this.impose(this.ingress(ß.module.sheetjs)); // admin.channel/ContextualAll.mjs uses it when a user exports
```

**The relations are sealed at the end of the boot.** When the last boot step of a thread has run, `thread.mjs` seals the relations of that thread (`core/module-manager.mjs`, Relations). After that:

- `this.ingress(ß.module.X)` of a target that the module reached during boot works as before, from every file of the module. It records nothing.
- `this.ingress(ß.module.X)` of any other target throws, with a red `Ingress refused` line that names the file and the target. The call fails, and the thread continues.
- `this.impose(value)` records nothing. An `undefined` value throws instead of ending the thread.

Each thread has its own relations. An ingress in `module@servers.mjs` declares nothing on the worker: if a file that loads on every thread uses the target, declare it in `module.mjs`. The offline check compares the threads too.

**A selftest names the kind of its dependency.** Three forms exist:

| Form | Where | Reaches | Graph |
|---|---|---|---|
| `this.ingress(ß.module.X)` | module code | a module reached during boot | module graph |
| `this.ingress.ontest.declared(ß.module.X)` | selftest | a dependency of the tested module | none, the module graph holds it |
| `this.ingress.ontest.extra(ß.module.X)` | selftest | any loaded module | test graph |

Use `declared` when the module reaches the target during boot on every thread where the test loads. Use `extra` in all other cases. `check-ingress-at-boot.mjs` names each call with the wrong form. `ingress.ontest` in module code throws. The test graph adds no edge to the module graph, so a test can reach a module that depends on the tested module.

The CLI `eval`/`exec` reach every loaded module with the plain form. Selftests and the CLI record no relation. The module code they call keeps the ordinary rule.

A channel that HMR applies to a running thread keeps that thread's sealed relations. If the edit reaches a new module, declare the module and restart the thread.

**`this.impose(value)`** — availability guard. Verifies the value is defined and returns it; the context-bound form also records a dependency edge. An undefined value stops the thread during boot (exit 107); after boot the context-bound form throws. Any defined value is accepted: a function or module resource is keyed by its identity, a plain value (a ß global object, an instance) by its ß name when it is one, else by its type. Use it to declare dependencies on global service factories (`ß.database`, `ß.id`, …) and to guard the result of an ingress capture. A module that calls a service factory (`ß.database(…)`, `ß.id(…)`, …) must impose it with `this.impose(ß.<name>)` in one of its files, outside its selftests when production code calls it; this is checked offline by `check-service-factory-imposes.mjs` (§ Developer Tooling).

```javascript
// In module.mjs — declare and capture dependencies
export default async function () {
    // Just declare dependency on a global service factory (side effect only, no return needed)
    this.impose(ß.database);

    // Capture a function from another module for local use
    const getIcons = this.impose(this.ingress(ß.module["mdi-icons"]).run.getIcons);
    const { icons } = await getIcons();

    // Multiple dependencies in the return object
    return {
        formatParser: this.impose(this.ingress(ß.module.vuetiform).run.formatParser),
        operation: this.impose(this.ingress(ß.module.database).run.operation),
    };
}
```

**`this.import(path)`** — Dynamic ES6 module loading. Loads an `.mjs` file by path and returns its exports. Used internally by loaders, and occasionally in modules that need to load files from subdirectories.

```javascript
// Dynamically load a file — used mainly by loaders
const { default: fn, ...exports } = await this.import("./subfolder/file.mjs");
```

**When to use which:**

-   Need a function from another module? → `this.ingress(ß.module.X)` (wrap the capture in `this.impose()` to guard availability)
-   Need to declare a dependency on a global service factory? → `this.impose(ß.database)`
-   Need to dynamically load a local `.mjs` file? → `this.import()`
-   There is no `ß.run.otherModule.fn()` — the top-level `ß.run`/`fun`/`store`/`rpc`/`aid` objects hold no per-module buckets (closed namespaces), and the namespace-scan boot gate exits (109) on a bare cross-module reference. Cross-module access goes only through `this.ingress(ß.module.X)`.

#### Frontend dependencies (backend side)

Vue components that import from another module's directory (via `@/other-module/...` aliases) create a **frontend cross-module dependency**. These must also be tracked with `impose()` in the dependent module's `module.mjs` (or `module@<thread>.mjs`).

```javascript
// In module.mjs — declare frontend dependencies
export default async function () {
    // Backend dependencies
    this.impose(ß.database);

    // Frontend dependencies — Vue components import from these modules
    this.impose(ß.module.channelio); // uses @/channelio/ComponentHandler.mjs
    this.impose(ß.module["socketio-client"]); // uses @/socketio-client/Client.mjs
    this.impose(ß.module.keyboard); // uses @/keyboard/keyboardControll.mjs
}
```

**Rule:** If any `.vue` file in your module imports from `@/other-module/...`, add `this.impose(ß.module["other-module"])` to your module file. This ensures the dependency graph is complete for both backend and frontend relationships.

Common frontend dependencies to watch for:

-   `@/channelio/ComponentHandler.mjs` → `this.impose(ß.module.channelio)`
-   `@/socketio-client/Client.mjs` → `this.impose(ß.module["socketio-client"])`
-   `@/keyboard/keyboardControll.mjs` → `this.impose(ß.module.keyboard)`
-   `@/vuetiform/...` → `this.impose(ß.module.vuetiform)`
-   `@/conversation/...` → `this.impose(ß.module.conversation)`
-   Any `@/module-name/Component.vue` → `this.impose(ß.module["module-name"])`

**Build-time validation:** The build system automatically scans Vue/mjs files for `@/module-name/...` imports and builds a frontend dependency graph (`ß.frontendDependencies`). The dependency-graph tool cross-references this with backend `impose()` declarations and reports any missing entries.

#### Frontend impose utility (client side)

Separate from the backend `this.impose()`, the frontend has its own `impose()` utility for explicit dependency tracking within Vue components and frontend `.mjs` files. This is a **different mechanism** with two halves: at build time, the scanner validates every `impose()` call and fails the build (exit 108) for modules missing from the build; at runtime in the browser, `impose()` checks the generated available-modules list and logs a console error when the dependency is not available.

```javascript
// In a Vue component or frontend .mjs file
import { impose } from "@/boilerplate/impose.mjs";

// Declare that this component depends on the channelio module
impose("channelio");
```

`impose(dependency)` takes a single module name and returns nothing — it is a declaration plus a runtime availability check, not a loader. Use the backend `this.impose()` in `module.mjs` for dependency graph tracking; use the frontend `impose()` in Vue/mjs files for explicit client-side dependency declarations.

### Documentation storage

`ß.RUNTIME.documentation` resolves to project-local `runtime/application-documentation`. `ß.RUNTIME.frameworkDocumentation` resolves to `runtime/framework-documentation`, a symlink created at startup to `../@boilerplate/documentation`. Framework-authored manuals and the framework changelog live in `@boilerplate/documentation/`. To adopt an existing `runtime/documentation`, stop the deployment and run `bash @boilerplate/tooling/migrate-runtime.sh --apply`. The project-root `documentation` alias is no longer required.

The root `project.log` is a stable symlink to `runtime/log/current/project.log`. It is created without replacing existing files or foreign links. Codepad follows this path across run changes, with `var/project.log` fallback for old projects. Launcher commands retain their own output at `runtime/log/launcher.log`; application writers stay pinned to their run.

`.env` is optional: startup and restart scripts load it only when present and do not create an empty file. Deployment installation can still create one for instance identity and port settings. MongoDB configuration lives in `config/mongodb.json`.

### Private instance configuration

Operational settings live in `config/` (`ß.CFG`); credentials explicitly marked `secret: true` in module config definitions live in `secrets/` (`ß.SECRETS`, override `SECRETS_DIR`). The config loader adopts existing credential files before loading them, preserving signing identity and refusing conflicting copies. Both directories remain private and instance-owned. Durable data stays under `datastore/`, and TLS identity stays under `runtime/`. See `@boilerplate-loaders/config/module.md` for migration and concurrent first-boot guarantees.

The installed systemd application service permits at most five starts within 300 seconds. Persistent boot failures leave the unit failed rather than repeatedly restarting MongoDB. Correct the reported cause before `systemctl reset-failed` and restart; existing service files receive the limit when installation updates them.

Process failure policy: the bootstrap rejection handler exits 110 and is replaced by the full diagnostic handler when logging loads; unhandled rejections are not reported twice. The one exception is a rejection of a promise created by operator code run through `ß.eval` (the CLI's `eval`/`exec`): it is reported once with `đ` and the thread keeps running (`ß.unhandledRejection.evalScope`, `@boilerplate-general/debug-logging`). The other exception is a shutdown interruption — a rejection the process's own close phase caused, claimed by a participant's classifier while leaving (§ Shutdown above): one notice, no exit 110. Uncaught exceptions exit 111. Every child exit reaches the master's lifecycle callback, including code 0. Services respawn, essential exits fail the application, and tasks that exit before readiness fail the boot. Failure exits are immediate; orderly exits go through the phased shutdown (§ Shutdown above).

Timer events are hooks (`second`, `minute`, `hour`, `day`), not a timers/ module-directory loader. The database-patterns loader registers pattern directory names, not a database-patterns/ directory convention.

Additional framework collections: `@ai-modules`, `@fox-modules`, `@gui-modules`, `@hello-modules`, `@installation-modules`, `@network-modules`, `@users-modules`, `@vuetiform-modules`. Consult each collection documentation.md for its scope.

Core path/instance authorities: core/instance.mjs, core/aid-release-profile.mjs, core/runtime-paths.mjs, core/datastore-paths.mjs and core/unit-mode.mjs. Logging includes ß.bootlog.mjs, ß.selftestRoute.mjs and include/makeLogger.mjs.

Current standalone tooling inventory:

-   `tooling/authorize-key.sh`
-   `tooling/check-aid-parity.mjs` (with `check-aid-parity.allow.txt`, `aid-parity-sites.mjs` and `test-aid-parity.mjs`)
-   `tooling/check-doc-coverage.mjs`
-   `tooling/check-factory-closure.mjs`
-   `tooling/check-fun-purity.mjs`
-   `tooling/check-hook-declarations.mjs`
-   `tooling/check-hook-replacements.mjs`
-   `tooling/check-include-climbs.mjs` (with `check-include-climbs.allow.txt`)
-   `tooling/check-include-imports.mjs` (with `check-include-imports.allow.txt` and `computed-specifiers.mjs`)
-   `tooling/check-mjs-syntax.mjs` (with `source-exclusions.mjs`, shared with `eslint.config.mjs`)
-   `tooling/check-module-dirs.mjs` (with `check-module-dirs.allow.txt`, `module-dirs-allow.mjs`, `framework-collections.txt`)
-   `tooling/application-allow-lists.mjs` (an application's `<gate>.allow.txt` for the seven ratcheted gates)
-   `tooling/check-module-entrypoint-lines.mjs`
-   `tooling/check-module-md-headings.mjs` (with `check-module-md-headings.allow.txt`)
-   `tooling/check-module-names.mjs`
-   `tooling/check-namespace-scan.mjs`
-   `tooling/check-optional-dependencies.mjs` (with `check-optional-dependencies.allow.txt` and `optional-dependency-sites.mjs`)
-   `tooling/check-pitfalls-headings.mjs`
-   `tooling/check-raw-driver-access.mjs` (with `check-raw-driver-access.allow.txt` and `raw-driver-sites.mjs`)
-   `tooling/check-read-scope.mjs` (with `read-scope-sites.mjs`)
-   `tooling/check-relative-imports.mjs` (with `check-relative-imports.allow.txt`, `check-relative-imports.computed.allow.txt`, `import-specifiers.mjs`, `import-sites.mjs`, `computed-specifiers.mjs`, `allow-list-ratchet.mjs` and `relative-imports-standalone.mjs`)
-   `tooling/check-run-store-exports.mjs`
-   `tooling/check-selftest-exports.mjs`
-   `tooling/check-selftest-global-swap.mjs` (with `check-selftest-global-swap.allow.txt`)
-   `tooling/check-ingress-at-boot.mjs`
-   `tooling/check-service-factory-imposes.mjs` (with `check-service-factory-imposes.allow.txt`)
-   `tooling/cli.sh`
-   `tooling/datastore-paths.mjs`
-   `tooling/dependency-graph.mjs`
-   `tooling/eslint.config.mjs`
-   `tooling/install-instance.sh`
-   `tooling/lint.sh`
-   `tooling/migrate-datastore.mjs`
-   `tooling/migrate-datastore.sh`
-   `tooling/migrate-runtime.sh`
-   `tooling/offline-gates.mjs` (runs every `check-*.mjs`; reads `framework-collections.txt` through `module-dirs-allow.mjs`)
-   `tooling/operator-script-check.sh`
-   `tooling/ready.sh`
-   `tooling/runtime-paths.mjs`
-   `tooling/test-datastore.mjs`
-   `tooling/test-runtime.mjs`
-   `tooling/tests.sh`
-   `tooling/uplink-boilerplate.sh`
-   `tooling/verify.sh`
-   `tooling/wipe-var.sh`

Installer dependency failures (`dnf.sh` or `npm.sh`) abort before enabling or starting the service. jq and flock are installed before module provisioning. Runtime scratch is `runtime/temporary/`. Restart ownership sentinels are paired with their owning checkout, including symlinked framework sources. Deployment error diagnostics identify script and line without logging command contents.

Datastore adoption checks backup-filesystem available space before creating its in-progress marker, budgeting the full source size plus max(1 GiB, 10%) reserve even on reflink-capable filesystems. Backup failures before any rename report sources untouched and remove only their own marker; partial backup artifacts remain for inspection. Successful backups are retained until an operator verifies the migration and archives/removes the selected backup explicitly. Interrupted or partially completed renames retain the boot-blocking recovery marker.
