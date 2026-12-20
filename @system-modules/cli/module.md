# cli - IPC Command Execution

> **Execution environment:** The source container is for authoring and offline
> checks only. Framework/application startup, restarts, live CLI, selftests,
> database operations and browser verification belong on the selected devstage
> or production host, never in the source container or through a local mount.
> See `@boilerplate/documentation/deployment-environments.md` for host mapping
> and remote execution. Historical local-run examples do not override this rule.

External CLI access to running threads via Unix domain sockets. Execute JavaScript code in the context of any running thread from the terminal.

## Quick Reference

The D250 application provides a root `cli.sh` wrapper: use `./cli.sh status`,
`./cli.sh eval 'ß.THREAD'`, or `./cli.sh @admin eval '...'`. It forwards all
arguments to the framework helper and anchors execution to its project directory.

The friendliest entry point is `@boilerplate/tooling/cli.sh` — it
auto-detects the starter, routes to the **worker** thread by default,
targets other threads with an `@<thread>` first argument, and degrades to an
offline command set (`help`, `status`, `threads`, `log`) when the
application is not running.
`status` also prints the first line of every `runtime/reports/<name>.status`
file (a module's last-run line, e.g. `database-backup`).

It serves exactly one instance: the project tree the script lives in (reached
through that checkout's own `@boilerplate` link — invoke it from the project
you mean, or through the project's root `cli.sh` wrapper). "Running" is the
launcher lease on `runtime/processes/application.lock`, the same `flock` the
starter holds; executables left behind by a stopped instance are reported as
STALE, never as running. Only executables whose symlink target resolves inside
this project count, and more than one starter prefix is refused unless
`STARTER=<name>` picks one. Pinned by
`@system-modules/tester@dev/selftest@worker/cli-instance-binding.mjs`.

The wrapper obtains the runtime paths and current run in a single Node invocation.
Every call discovers the starters again. One owned link proves that a starter
exists, then the wrapper checks the requested thread's own executable before
dispatch. A listing still checks each link individually.

```bash
bash @boilerplate/tooling/cli.sh                      # brief help (+ live command list)
bash @boilerplate/tooling/cli.sh eval 'ß.THREAD'      # → worker
bash @boilerplate/tooling/cli.sh @admin eval '...'    # → admin thread
bash @boilerplate/tooling/cli.sh status               # works offline too
```

Note: a completed `task` thread (builder, doctag, tester) leaves a stale
socket behind — addressing it reports `ECONNREFUSED` on that socket path.
The instance-level answer (`status`) does not depend on any socket: it is the
lease, so a stopped instance whose `cli/` directory was never cleaned still
reads NOT RUNNING.

The raw per-thread executables underneath:

```bash
# Run JS code in a thread
runtime/processes/cli/<starter>.<thread> eval '<expression>'

# Run a JS file in a thread context
runtime/processes/cli/<starter>.<thread> exec /path/to/file.js

# Pipe code via stdin
echo 'const x = "hello"; return x' | runtime/processes/cli/<starter>.<thread> eval -
cat script.js | runtime/processes/cli/<starter>.<thread> exec -

# Cleanly respawn a thread (reloads its code; no crash backoff)
runtime/processes/cli/<starter>.<thread> restart
runtime/processes/cli/<starter>.<thread> restart <otherthread>

# List available commands for a thread
runtime/processes/cli/<starter>.<thread>

# List available thread executables
ls runtime/processes/cli/<starter>.*
```

## Commands

### eval - Evaluate JavaScript Inline

Executes JavaScript code with access to the full `ß` namespace and all framework globals. The code runs with the **CLI module context bound as `this`**, so you can also use `this.ingress(ß.module.X)`, `this.log`, etc. Single expressions are auto-returned (like a REPL). Multi-statement code can use explicit `return`.

**Syntax:**
```bash
runtime/processes/cli/<starter>.<thread> eval '<expression or statements>'
runtime/processes/cli/<starter>.<thread> eval --system '<code that writes / needs system perms>'
runtime/processes/cli/<starter>.<thread> eval --user <email> '<code in that user's permission context>'
echo '<code>' | runtime/processes/cli/<starter>.<thread> eval [--system|--user <email>] -
```

**How it works internally:**
1. Shell arguments after `eval` are joined with spaces (or stdin is read when `-` is given)
2. Both the expression form (`return <code>`) and the statement form (`<code>`) are compiled up front using the AsyncFunction constructor
3. If the expression form compiles, it is executed (auto-return behavior)
4. Otherwise, if the statement form compiles, it is executed (explicit return needed)
5. If neither compiles, the expression form is executed to surface the syntax error
6. The return value is serialized; objects are formatted with `util.inspect`
7. Empty input throws a usage error

**A promise the snippet does not await** (an inner async IIFE, a `.then` without catch) may reject after the command returned. That rejection does not exit the thread: it is reported once as a đ box headed `unhandledRejection from cli eval: <first line of the snippet> — thread kept running`. `ß.eval` runs the code inside `ß.unhandledRejection.evalScope` (see `@boilerplate-general/debug-logging`), entered inside the `--system` / `--user` context switch, so this holds in every mode. `exec` does the same, labelled `cli exec: <file>`. A rejection of the snippet's own returned promise is still the command's FAILED result, as before.

**Examples:**
```bash
# Get the thread name (expression - auto-returned)
runtime/processes/cli/hangmaffia.admin eval 'ß.THREAD'

# Get the starter/application name
runtime/processes/cli/hangmaffia.admin eval 'ß.STARTER'

# List all loaded modules
runtime/processes/cli/hangmaffia.admin eval 'ß.modules().sort().join(", ")'

# List all keys in the ß namespace
runtime/processes/cli/hangmaffia.admin eval 'Object.keys(ß).sort()'

# Call a module procedure (loader namespaces are closed — reach via the live context)
runtime/processes/cli/hangmaffia.admin eval 'await ß.ModuleManager.getModuleContext("moduleName").run.procedureName({})'

# Access configuration
runtime/processes/cli/hangmaffia.admin eval 'ß.CFG'

# Multi-statement code (needs explicit return)
runtime/processes/cli/hangmaffia.admin eval 'const x = 1; const y = 2; return x + y'

# Code with quotes — pipe via stdin to avoid shell escaping
echo 'const x = "hello world"; return x' | runtime/processes/cli/hangmaffia.admin eval -
```

**Shell quoting:** Use single quotes around the code to avoid shell interpretation of special characters. For code that contains single quotes or complex escaping, pipe via stdin with `eval -`.

**Reaching another module's procedures.** `eval`/`exec` run with the CLI module context as `this`, and the loader namespaces `ß.run`/`ß.fun`/`ß.store`/`ß.rpc` are **closed** (no per-module buckets — `ß.run.other.proc` is `undefined`). Service factories (`ß.database`, `ß.basedata`, `ß.id`, `ß.context`, `ß.hooks`, `ß.translate`, …) remain global and work directly. To call a peer module's procedure, use either:

```bash
# explicit + lenient (returns undefined on unknown module) — preferred for ad-hoc probing
runtime/processes/cli/app.worker eval 'await ß.ModuleManager.getModuleContext("document-seeder").run.writeSeedDocument({})'

# via the bound context — the same idiom as in-module code
runtime/processes/cli/app.worker eval 'await this.ingress(ß.module["document-seeder"]).run.writeSeedDocument({})'
```

The context has the operator role: it reaches every loaded module and records no relation. The strict call-form `this.ingress("typo")` throws on an unknown module. For tentative lookups prefer `ß.ModuleManager.getModuleContext(name)` (returns `undefined`) or the lenient property form `this.ingress.X`.

**Permissions — `--system` and `--user <email>`.** Without a flag the snippet runs context-less: reads work as-is, and code that needs a permission context is refused. Two opt-in context flags (immediately after `eval`/`exec`) change that:

- **`--system [--principal <name>]`** runs the snippet under `ß.context.runAsSystem` — bypasses every permission **and** protected-collection gate. Use it deliberately. It declares an **operator principal** for the invocation (`@boilerplate-general/ambient-context`, "Declared principal"): named by `--principal <name>`, otherwise by the invoking OS account, which the client sends as `user` in the envelope. With neither, the command is refused (exit 1) before any code runs: the name is never guessed. Each invocation mints its own run id (a UUID), shown in one notice line `eval --system as operator:<name> run <id>`.
- **What is recorded.** Every document-path write the snippet makes (a basedata, datapoints, calculation or catalog save or remove, `Document.save()` / `.remove()` and the pattern savers) leaves one row in `system.user_activity_log`, exactly as a user's write does, with the operator in place of the user: `actor` `operator:<name>`, `principal` `{ kind, name, run }`, `run_id`, `document_id`, `rev`, `operation`, `outcome: "committed"` (`@database-modules/user-activity-log/module.md`). A restore script therefore leaves one row per document it writes; `tooling/restore-bulk-patched-jobs.sh` only passes `--principal restore-bulk-patched-jobs`, and a target it could not write has no row and stays named in its own `NOT restored …` output.
- **What is not recorded** — raw-client writes, writes after the snippet settled (a detached callback), per-document detail of bulk rows and the rest — is the one list in `@database-modules/user-activity-log/module.md`, "Writes under a declared principal".
- **When the activity store fails.** The write stands; the store failure is logged once as a red `user activity log write failed: …` line (by the activity log, exactly as for a user's write), and the command ends with exit 1: its answer names the run, the writes left without a row and the snippet's own output. Nothing is stopped or rolled back. Without the user-activity-log module nothing is recorded and nothing fails. A write the snippet leaves floating may record its failure after the command answered; it does not change the exit status.
- **One principal per invocation.** Code inside declares no second one: `ß.context.runAsSystem(fn, { principal })` there throws `PrincipalAlreadyDeclaredError`, and the snippet cannot end its principal early (it carries no ender).
- **Only `--system` reads failures.** The exit status follows the principal this command declared; an unflagged or `--user` command never looks at a principal of an enclosing run (an in-process `run.command` call inside a job).
- **`--user <email>`** runs the snippet in that user's **real** permission context (email lowercased). This module does not look the user up: it calls the `evalUser` hook, which `@users-modules/users` handles on **server threads** (admin/fox/login/…), because finding a user needs the database. Where no handler is loaded — the worker, or an application without users — `--user` fails with a clear error, so target a server thread (`@admin eval --user …`). An unknown email fails without running the code. Examples: `@users-modules/users/module.md`.

Both are opt-in on purpose: the default context-less run preserves the ability to observe real permission behavior. The flags compose with stdin (`eval --system -`, `eval --system --principal <name> -`, `eval --user x@y.z -`).

### exec - Execute a JavaScript File

Reads a file from disk and passes its entire content to `ß.eval()`. The file content is treated as an async function body, same as `eval`. Relative paths are resolved against the caller's working directory.

**Syntax:**
```bash
runtime/processes/cli/<starter>.<thread> exec /absolute/path/to/file.js
runtime/processes/cli/<starter>.<thread> exec --system /absolute/path/to/file.js
runtime/processes/cli/<starter>.<thread> exec --user <email> ./script.js
runtime/processes/cli/<starter>.<thread> exec ./relative/path.js
cat script.js | runtime/processes/cli/<starter>.<thread> exec [--system|--user <email>] -
```

**Example file** (`/tmp/inspect-thread.js`):
```javascript
const thread = ß.THREAD;
const starter = ß.STARTER;
const moduleCount = ß.modules().length;
return { thread, starter, moduleCount, timestamp: new Date().toISOString() };
```

**Run it:**
```bash
runtime/processes/cli/hangmaffia.admin exec /tmp/inspect-thread.js
```

**Error handling:** If the file cannot be read, exec fails immediately with a clear error message and exit code 1. It does not silently evaluate empty code.

Use `exec` when:
- The code is too complex for a one-liner
- The code contains quotes that are hard to escape in shell
- You want to reuse the same script across threads

### restart - Cleanly Respawn a Thread

Asks the master process to respawn a thread: graceful exit (SIGKILL after
5s if stuck), immediate re-fork, no crash backoff, no essential-shutdown
cascade. The fresh fork re-imports all module code from disk, so this is
the fast way to load single-thread code changes without a full `restart.sh`.

**Syntax:**
```bash
runtime/processes/cli/<starter>.<thread> restart            # respawn that thread
runtime/processes/cli/<starter>.<thread> restart <other>    # respawn another thread by name
```

The response is sent before the thread exits (the restart request is
delayed 250ms so the reply reaches the client socket). Restarting a
completed `task` thread (e.g. `builder`) re-runs it — issue that from
another thread's CLI, since a completed thread's socket is gone. Unknown
thread names return an error listing the valid threads.

### No Arguments - List Commands

Running a thread executable with no arguments shows all available commands:
```bash
runtime/processes/cli/hangmaffia.admin
```

## The ß Namespace in eval/exec Context

Code executed via `eval` or `exec` runs with full access to the thread's `ß` global namespace. Key members include:

### Identity and Configuration
| Key | Description |
|-----|-------------|
| `ß.THREAD` | Current thread name (e.g., `"admin"`) |
| `ß.STARTER` | Application starter name (e.g., `"hangmaffia"`) |
| `ß.CWD` | Working directory |
| `ß.RUNTIME.root` | Canonical project runtime directory |
| `ß.CFG` | Thread configuration object |
| `ß.HOSTNAME` | Server hostname |
| `ß.DEV` / `ß.PROD` | Development/production flags |

### Module System
| Key | Description |
|-----|-------------|
| `ß.modules()` | List all loaded module names |
| `ß.module(name)` | Inert module **marker** (identity only — no `.run`/`.fun`). Feed it to `this.ingress(...)` |
| `ß.ModuleManager.getModuleContext(name)` | The module's full live context — `.run` / `.fun` / `.store` / `.rpc` / `.ingress` |
| `ß.run` / `ß.fun` / `ß.store` / `ß.rpc` | Loader namespaces — **closed**: no per-module buckets. Reach a module via `getModuleContext(name).run.x` or `this.ingress(ß.module.X).run.x` |
| `ß.hooks` | The hook system (global, fired as `ß.hooks.<name>()`) |

### Communication (IPC between threads)
| Key | Description |
|-----|-------------|
| `ß.emit(event, data)` | Emit event on current thread |
| `ß.to(thread)` | Target a specific thread (e.g., `ß.to('worker').emit(...)`) |
| `ß.broadcast(event, data)` | Emit to all threads |
| `ß.on(event, handler)` | Listen for events |

### State
| Key | Description |
|-----|-------------|
| `ß.store` | Per-module state namespace — **closed**; reach a module's store via `getModuleContext(name).store` |

The database factories are the `@database-modules` globals of an application that loads them; see `@database-modules/documentation.md`.

### Utilities
| Key | Description |
|-----|-------------|
| `ß.eval(code)` | Dynamic async code evaluation |
| `ß.clone(obj)` | Deep clone |
| `ß.merge(a, b)` | Deep merge objects |
| `ß.sleep(ms)` | Async sleep |
| `ß.hexHash(str)` | Hash a string |
| `ß.slugify(str)` | Slugify a string |
| `ß.log(...)` / `ß.error(...)` | Logging |
| `ß.is.*` | Type checking (`ß.isString`, `ß.isObject`, etc.) |
| `ß.fs` | Node.js `fs` module |

## Architecture

### Socket path

Every thread (task threads included) listens at `runtime/processes/cli/ipc-<thread>.socket`, built by `cliSocketPath()` in `@boilerplate/core/unix-sockets.mjs`. The path is fixed because `tests.sh`, `ready.sh` and `verify.sh` find these sockets by name, so it is never relocated: a path over 107 bytes stops the boot in the master pre-flight with `# FATAL: cli: Unix socket path is N bytes (limit 107): <path>`, and the module itself throws rather than running without its socket. The client (`cli.mjs`) checks the path it derives from its own location the same way, which matters when it is reached through a longer alias of the project. The module reads the rule as `ß.UNIX_SOCKETS`; `cli.mjs` runs outside every thread, so it imports the core file directly under `// @standalone-core-import`.

### Protocol (v2 envelope)

The client and server communicate using a versioned JSON envelope over the Unix domain socket. The v2 protocol uses buffered reads and structured responses:

**Request (client → server):**
```json
{ "v": 2, "args": ["eval", "ß.THREAD"], "cwd": "/home/user", "stdin": "...", "user": "codepad" }
```
- `user`: the client's OS account (`os.userInfo().username`), the default operator name of `--system`. Informational, not authentication: the socket is owner-only (0o700), so whoever connects already is its owner. An in-process caller of `run.command` passes it the same way.
- `v`: protocol version (2)
- `args`: the command-line arguments (same as process.argv.slice(2))
- `cwd`: the caller's working directory (used by exec for relative path resolution)
- `stdin`: optional, present when `eval -` or `exec -` reads from stdin. The client locates the `-` with the same `fun/parseEvalFlags` the hooks use, so it follows an optional context flag (`eval --system -`, `exec --user <email> -`); a client that only looked at `args[1]` sent the literal `-` as the code (pinned by `selftest/stdin-after-context-flag`)

**Response (server → client):**
```json
{ "output": "admin\n\x1b[92m... DONE\x1b[0m", "exitCode": 0 }
```
- `output`: the formatted response text (with ANSI colors)
- `exitCode`: 0 for success, 1 for errors

**Backward compatibility:** The server detects v1 clients (bare JSON arrays) and responds with plain text, preserving compatibility with old client binaries.

**Stream safety:** Both client and server buffer socket data before parsing. The client half-closes after sending (signals end-of-request), the server accumulates until the full message is received. This handles fragmented reads safely. The client decodes the socket data as one UTF-8 stream, so a chunk boundary inside a multi-byte character does not corrupt it.

**Complete output before exit:** The client exits only after stdout has accepted the whole output, on the envelope path and on the v1 fallback path. This applies to any size and any stdout: terminal, file, pipe or ssh. On a pipe the write is asynchronous: an exit directly after the write dropped everything over the pipe buffer (64 KiB), and the exit code still said success. The exit code is the one the server returned, also for a large output. When the reader closes the pipe early (`| head`), the client stops writing and keeps that exit code. `selftest/large-output-pipe` pins this with more than 1 MiB through a slow pipe reader and into a file. Its three clients run on separate sockets. Each slow reader pauses after its server sends the response. The stdin flag cases also run concurrently and verify one request per argument list. Both tests wait for every client to exit before they release their fixtures.

### How the IPC System Works

```
Terminal                          Thread Process
   |                                    |
   |  runtime/processes/cli/hangmaffia.admin eval ... |
   |                                    |
   v                                    |
cli.mjs                                 |
   |  1. Resolves symlink to get        |
   |     real executable path           |
   |                                    |
   |  2. Extracts thread name           |
   |     from executable name           |
   |     ("admin" from "hangmaffia.admin")
   |                                    |
   |  3. Connects to Unix socket        |
   |     runtime/processes/cli/ipc-admin.socket  ---> module.mjs (net.createServer)
   |                                    |
   |  4. Sends v2 envelope + half-close |
   |     {v:2, args, cwd, stdin}   ---> buffered until complete
   |                                    |
   |                                    v
   |                              run/command.mjs
   |                                    |
   |                              calls cli({ args, cwd, stdin })
   |                              (merged clicmd hooks)
   |                                    |
   |                                    v
   |                              hooks/clicmd.eval.mjs
   |                              compile-first detection,
   |                              then ß.eval(code, this) executes
   |                                    |
   |                              Result formatted with
   |                              util.inspect + ANSI colors
   |                                    |
   |  5. Receives envelope     <--- connection.end({output, exitCode})
   |                                    |
   v                                    |
 Parses response, prints               |
 output, exits with exitCode           |
```

### Files

| File | Purpose |
|------|---------|
| `module.mjs` | Creates Unix socket IPC server, symlinks the CLI executable to `runtime/processes/cli/` |
| `cli.mjs` | The client executable (invoked from terminal). Resolves symlink, connects to socket, sends v2 envelope, parses response envelope, exits with proper exit code |
| `run/command.mjs` | Command dispatcher. Calls `clicmd` hooks with `{ args, cwd, stdin }`. Catches errors and returns exitCode. Formats values with `util.inspect`. Falls back to `clinfo` hooks for help |
| `hooks/clicmd.eval.mjs` | Handles `eval` command. Compile-first detection (expression vs statement), stdin support via `-` |
| `hooks/clicmd.exec.mjs` | Handles `exec` command. Resolves relative paths against caller cwd, fails hard on unreadable files, stdin support via `-` |
| `hooks/clinfo.eval.mjs` | Help text for `eval` command |
| `hooks/clinfo.exec.mjs` | Help text for `exec` command |

### Socket and Executable Naming

- **Socket path:** `runtime/processes/cli/ipc-<thread>.socket` (e.g., `runtime/processes/cli/ipc-admin.socket`)
- **Executable symlink:** `runtime/processes/cli/<starter>.<thread>` (e.g., `runtime/processes/cli/hangmaffia.admin`)
- All executables are symlinks pointing to `cli.mjs`
- The thread name is extracted from the executable filename: `path.basename(process.argv[1]).split(".").pop()`
- The symlink is resolved with `fs.realpathSync` to compute the correct socket directory

### Command Dispatch (run/command.mjs)

1. Calls all `clicmd` hooks with `{ args, cwd, stdin }`. Each hook checks `args[0]` and returns a result object if it handles the command, or `undefined` if not.
2. **Error-as-value contract:** a hook reports a command failure by returning an `Error` instance as its value (e.g. `{ eval: err }`). The dispatcher renders any `Error` value in red with a "... FAILED" banner and exitCode 1. Do NOT throw inside a `clicmd` hook — the hooks-loader wrapper swallows the throw (it is logged server-side only) and the command degrades to a message-less "Bad command".
3. Results from all hooks are merged into a single object.
4. Non-string values are formatted with `util.inspect` (objects, arrays render properly instead of `[object Object]`).
5. If any non-null/non-undefined values exist, they are joined with newlines and returned with "... DONE" and exitCode 0.
6. If no hook handled the command, `clinfo` hooks are called to display available commands.
7. Unrecognized commands show "Bad command" with help listing and exitCode 1.

## Extending with Custom Commands

Any module can register new CLI commands by adding hook files:

### Adding a Command

Create `hooks/clicmd.<commandname>.mjs` in your module:

```javascript
// hooks/clicmd.status.mjs
export default async function ({ args, cwd, stdin }) {
    // Only handle "status" command, return undefined for anything else
    if (args[0] !== "status") return;

    const info = {
        thread: ß.THREAD,
        uptime: process.uptime(),
        memory: process.memoryUsage().heapUsed,
    };

    // The returned object's values become the response
    // Objects are automatically formatted with util.inspect
    return { status: info };
}
```

### Adding Help Text

Create `hooks/clinfo.<commandname>.mjs` in your module:

```javascript
// hooks/clinfo.status.mjs
export default async function ({ args }) {
    // Only provide help when no args (listing all commands)
    if (args.length > 0) return;

    // Key should match the command name for proper sorting
    return { status: "status - show thread status information" };
}
```

**Important:** The key in the returned object determines sort order and deduplication. Use the command name as the key. If two hooks return the same key, one overwrites the other.

### Usage

```bash
runtime/processes/cli/hangmaffia.admin status
```

## Troubleshooting

### eval shows `undefined`

For single expressions, the result is auto-returned. If you see `undefined`, your expression didn't produce a value, or you have multi-statement code without an explicit `return` on the last value.

```bash
# Shows undefined (statements without return)
runtime/processes/cli/hangmaffia.admin eval 'const x = 1; const y = 2;'

# Returns the value (add return for multi-statement code)
runtime/processes/cli/hangmaffia.admin eval 'const x = 1; const y = 2; return x + y'
```

### eval with empty input

Running `eval` with no code shows a usage error instead of silently returning undefined.

### "Bad command" message

The command name is not recognized by any `clicmd` hook. Run the executable with no arguments to see available commands.

### Connection refused / socket not found

The thread is not running. Start the application with `bash restart.sh` and wait for the threads to initialize.

### eval returns [object Object]

This is fixed in v2 — non-string values are now formatted with `util.inspect` automatically. You no longer need `JSON.stringify` wrapping.

### Shell quoting issues

Use single quotes around code. For complex code with quotes, use stdin mode:

```bash
# Pipe code via stdin — no shell escaping needed
echo 'const x = "hello"; return x' | runtime/processes/cli/hangmaffia.admin eval -

# Heredoc for multi-line code
runtime/processes/cli/hangmaffia.admin exec - <<'EOF'
const modules = ß.modules();
return modules.filter(c => c.startsWith("database"));
EOF
```

### Exit codes

The CLI returns proper exit codes:
- **0**: command succeeded
- **1**: command failed (bad command, eval/exec error, file not found, etc.)

Failures print the error message in red with a "... FAILED" banner. This
makes the CLI usable in scripts: `runtime/processes/cli/app.admin eval 'expr' && echo "ok" || echo "fail"` —
the repository smoke-test harness (`@boilerplate/tooling/tests.sh` plus the
modules' `selftest/` directories) is built on
exactly this contract.

An empty transport response is failure (exit 1), including a thread exiting before it replies. Non-empty legacy text responses retain compatibility.
