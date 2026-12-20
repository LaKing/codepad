# environmental-constants - Boot-time environment constants on the global ß namespace

> **Execution environment:** The source container is for authoring and offline
> checks only. Framework/application startup, restarts, live CLI, selftests,
> database operations and browser verification belong on the selected devstage
> or production host, never in the source container or through a local mount.
> See `@boilerplate/documentation/deployment-environments.md` for host mapping
> and remote execution. Historical local-run examples do not override this rule.

Defines the per-process environment constants of the framework — `ß.CWD`, `ß.CFG`, `ß.THREAD`, `ß.HOSTNAME`, `ß.DEV`/`ß.PROD`/`ß.MODE`, the version trio `ß.BUILD_VERSION`/`ß.FRAMEWORK_VERSION`/`ß.APP_VERSION`, `ß.SESSION_COOKIE_NAME` and the rest — as one `ß.*.mjs` file per constant, each evaluated once by the core-loader when `@boilerplate-general` loads (before loaders and regular modules).

## Contracts

- `module.mjs` publishes `hexhashHostnameURL`, the URL of `ß.HEXHASH_HOSTNAME.mjs`: a constant's member is a plain value and cannot carry a URL, and document-id's `selftest@worker/hash-namespace` imports the default in a child process with no ß.
- Every file here is a fallback. The core-loader skips any `ß.*.mjs` file whose property is already defined, and the thread bootstrap assigns `PROJECT`, `STARTER`, `CWD`, `THREAD`, `THREADS` plus everything supplied by the application entry (`boilerplate({ ... })`) and module `boilerplate.mjs` files onto `ß` before module loading — so a same-named entry option overrides the default computed here.
- Values are computed once at load and stay fixed: after boot, `seal(ß)` makes the top-level bindings non-writable.
- No deployment literal lives in the framework: `ß.HOSTNAME`, `ß.EDITOR_LINKBASE` and `ß.EDITOR_SITELINK` qualify a bare `os.hostname()` with `ß.DEFAULT_DOMAIN || process.env.DEFAULT_DOMAIN`, and the editor URLs use port `ß.EDITOR_PORT || process.env.EDITOR_PORT || 9001`.
- `ß.CFG` creates the config directory (`process.env.CFG || process.env.CONFIG_DIR || "./config"`) and tightens its permissions to 0700.

## Pitfalls

- Several names suggest the wrong type: `ß.CFG` is the config directory path (a string), not a config object; `ß.BPLOG` is the log directory path, not a flag; `ß.CLI` (entry script is `cli.mjs`) and `ß.LANHOST` (hostname is in 192.168/16, 10/8 or 172.16/12) are booleans, not strings.
- **Run mode is per-INSTANCE and has ONE authority.** `ß.DEV`, `ß.PROD`, `ß.MODE` and `ß.DEVELOPMENT_HOSTNAME` all answer from `process.env.NODE_ENV`, which the master canonicalises from the unit's declaration before it forks (`@boilerplate/core/unit-mode.mjs`, captured in `@boilerplate/starter.sh` BEFORE `.env` is sourced and frozen at module-evaluation time before any entry statement runs). An entry config key `PROD`/`DEV`/`MODE` is STRIPPED at both assign sites — ignored, never fatal. `ß.DEVELOPMENT_HOSTNAME` no longer compares `os.hostname()`: a production and a development instance can share a hostname, so a host cannot decide a mode.
- **The instance kind has ONE authority too.** `ß.EPHEMERAL_INSTANCE` answers from `process.env.BP_INSTANCE_KIND`, which the master canonicalises from `@boilerplate/core/instance-kind.mjs` (captured in `@boilerplate/starter.sh` BEFORE `.env`, by `@boilerplate/instance-kind.sh`). Only a starter that exported `BOILERPLATE_INSTANCE=ephemeral` makes it true; an entry key `EPHEMERAL_INSTANCE` is stripped at both assign sites. Its test is `@system-modules/tester@dev/selftest@worker/instance-kind.mjs`.
- **Instance identity is `ß.PUBLIC_PORT` → `ß.INSTANCE_TAG` → cookie names.** The master resolves `PUBLIC_PORT` (entry `SERVER_PORT` > env `SERVER_PORT` > 443), `VITE_PORT` (entry > env > 9000) and `INSTANCE_TAG` once and hands all three to every thread in the init payload — so there are no fallback files for them here, and no two threads can disagree. `ß.SESSION_COOKIE_NAME` = `ß.STARTER + ß.INSTANCE_TAG`; the tag is `""` at 443, so a single-instance deployment's cookie names are byte-identical to what they have always been.
- **`ß.PORTS`, `ß.RESERVED`, `ß.READY_THREADS` and `ß.LISTENERS` are init-payload state, not constants.** The master ships them at every fork; `@boilerplate/core/init-threads.mjs` consumes them into `ß.thread.port()` / `ß.thread.acquirePort()` / `ß.thread.readyAtFork()` / `ß.thread.listenerPort()`. `ß.READY_THREADS` is only the fork-time view the proxy seeds from; a peer's live status is `ß.thread.status()`, fed by the master's `thread:readiness` snapshots, not by this key. Read them through those accessors — the raw keys are a transport detail and, like `PUBLIC_PORT`/`VITE_PORT`/`INSTANCE_TAG`, have no constant file here. **`ß.READY_THREADS` is not `ß.READY`:** `ß.READY` is this thread's own boot-completion flag (`@boilerplate/thread.mjs`, gated on by RPC, permissions and database operations) and must never be an init-payload key — shipping the thread list under that name once told every thread it had finished booting before it started.
- **This module's own regression tests live elsewhere**: the instance-identity, run-mode, port-rule and version-composition tests are `@system-modules/tester@dev/selftest@worker/instance-*.mjs`. A module of this collection holds no `selftest/` (`@boilerplate-loaders/documentation.md`, Loader Execution Order).
- **Version has one owner per component.** `ß.FRAMEWORK_VERSION` reads `@boilerplate/version`; `ß.APP_VERSION` reads root `version` and is `null` when that path resolves to the framework file (a symlink — the framework repo, and a framework-only deployment); `ß.BUILD_VERSION` is the composition (`0.4.104` or `0.4.104:7`). `ß.BUILD_VERSION` is self-contained rather than reading the other two, because files load in sorted filename order and `FRAMEWORK_VERSION` sorts after it.
- `ß.DEBUG` is enabled by the literal argv word `debug` (or a pre-assigned entry option), not by a `DEBUG` environment variable. Environment inputs include `CFG`/`CONFIG_DIR`, `EDITOR_PORT`, `DEFAULT_DOMAIN`, `NODE_ENV`, `PWD`, `SECRETS_DIR`, `BPLOG` and `BP_RUN_LOG`.
- This module does not parse `.env`; the shell launcher (`@boilerplate/starter.sh`) exports `.env` entries into the process environment before node starts.
- The master publishes named `ß.RUNTIME` paths; the retired runtime alias is no longer exported. Runtime paths ignore inherited `VAR` and `LOG` overrides.
- **`ß.RUNTIME`, `ß.DATASTORE` and `ß.SECRETS` have no file here.** A fallback file would have to import `@boilerplate/core/`, which module code may not (`check-relative-imports.mjs`). The master sends `RUNTIME` and `DATASTORE` in every init payload; `@boilerplate/thread.mjs` computes `ß.SECRETS` from `core/secrets-directory.mjs` before modules load, unless the entry supplied one.
- Files load in sorted filename order. A cross-reference resolves only if the target sorts earlier (`ß.LANHOST` reads `ß.HOSTNAME`) or was injected by the starter (`ß.BPLOG` reads `ß.THREAD`); `ß.DEV`/`ß.PROD` no longer cross-reference each other at all — both read the canonical `NODE_ENV` directly, so load order cannot decide a mode. `ß.SESSION_COOKIE_NAME` reads `ß.STARTER` and `ß.INSTANCE_TAG`, both starter-injected.
- **The kernel does not read `ß.DEV` / `ß.PROD` for its own `@dev` / `@prod` gate.** Module folders, `module@dev.mjs` files and loader directories are gated through `core/unit-mode.mjs` (`threadMode`, the same canonical `NODE_ENV`), because the gate runs while this collection is still loading: the modules that sort before this one (`acorn` … `debug-logging`) would otherwise see neither constant and be loaded in no mode. `tester@dev/general-invariants` pins that the two agree.
- In a normally forked thread, `ß.THREAD` and `ß.THREADS` arrive pre-assigned from the starter over IPC, so the fallback files here never run for them.

## Runtime layout

The master supplies `ß.RUNTIME` (the named directories, including `mongodb`, plus `cwd` and
`root`), `ß.RUN_LOG` (one immutable full-start directory) and `ß.BPLOG`
(one immutable thread attempt). Shell callers source `@boilerplate/runtime.sh`;
both call the core runtime path resolver. `ß.CWD` stays the canonical instance
root; inherited editor `VAR`/`LOG` cannot redirect it. Runtime paths are not a deletion permission. `ß.BPLOG` is supplied before logging bootstrap.

`ß.DATASTORE` exposes canonical project-owned root, maildir, database, mongodb, mongodbData
and documentFiles paths. `mongodbData` is the durable database-file directory;
`ß.RUNTIME.mongodb` holds generated MongoDB configuration and retained recovery markers. The master supplies it before module initialization;
standalone resolution uses core/datastore-paths.mjs. It does not override ß.CWD.

- `ß.SECRETS` resolves `SECRETS_DIR` or `<project>/secrets` (`@boilerplate/core/secrets-directory.mjs`, which the standalone credential tools import directly). The config loader creates it privately and moves files explicitly marked `secret: true` there; non-secret config remains at `ß.CFG`.

- `ß.HEXHASH_HOSTNAME` is an entry-overridable database ID namespace, defaulting
  to the same hostname resolver as `ß.HOSTNAME` (it sorts before HOSTNAME). It
  does not change service URLs, cookies, credentials or runtime node identity.
  See `document-id/module.md` for isolated database copies and seed metadata.
