# Documentation Index

Compact reference to all module collections and modules.

## @boilerplate

Core framework. See: `@boilerplate/`

## @boilerplate-general

Documentation: `@boilerplate-general/documentation.md`

| Module | Description | Path |
|--------|-------------|------|
| acorn | Exposes the Acorn JavaScript parser as `ß.acorn` and uses it to decompose server-side validate functions into source strings that vuetiform rebuilds on the … | `@boilerplate-general/acorn/module.md` |
| ambient-context | Provides the global `ß.context` accessor — request-scoped data (user identity, groups, permissions) carried across async call chains by Node's … | `@boilerplate-general/ambient-context/module.md` |
| date-and-time | Global `ß.*` functions for date/time formatting (`ß.date`, `ß.time`, `ß.now`, `ß.durationTime`) and hex-encoded UNIX timestamps (`ß.timestamp`, … | `@boilerplate-general/date-and-time/module.md` |
| debug-logging | Defines the global authoring-time logger `Ł` (`ß.devlog`, colored variants `Ł0`–`Ł9`), the error glyphs `đ` (`ß.determinator`, log-and-continue) and `Đ` … | `@boilerplate-general/debug-logging/module.md` |
| environmental-constants | Defines the per-process environment constants of the framework — `ß.CWD`, `ß.VAR`, `ß.CFG`, `ß.THREAD`, `ß.HOSTNAME`, `ß.DEV`/`ß.PROD`/`ß.MODE` and the rest — … | `@boilerplate-general/environmental-constants/module.md` |
| eval-functions | Defines the global primitives `ß.eval` and `ß.function` for executing dynamically constructed JavaScript with differing levels of isolation. | `@boilerplate-general/eval-functions/module.md` |
| fs | Filesystem helper functions on the global `ß.fs` namespace: async/sync existence checks, recursive file listing, SHA-256 file checksums, one-level directory … | `@boilerplate-general/fs/module.md` |
| helper-functions | Stateless one-file-per-helper utilities loaded onto the global `ß` namespace (`ß.<name>.mjs` → `ß.<name>`): deep clone/merge/compare/freeze, dot-path property … | `@boilerplate-general/helper-functions/module.md` |
| multilingual-support | Resolves inline multilingual strings of the form `¤¤&en English text ¤¤&hu Magyar szöveg ¤¤` into a single language, and defines the framework's language … | `@boilerplate-general/multilingual-support/module.md` |
| type-determination | Global `ß.is*` type predicates (`ß.isString`, `ß.isArray`, `ß.isObject`, ...) plus `ß.typeof`, all classifying values by their `Object.prototype.toString` tag … | `@boilerplate-general/type-determination/module.md` |

## @boilerplate-loaders

Documentation: `@boilerplate-loaders/documentation.md`

| Module | Description | Path |
|--------|-------------|------|
| aid | Loads AI tool definitions from `aid/` directories in modules into the global `ß.aid` namespace — the single tool registry serving both AI assistants (chat … | `@boilerplate-loaders/aid/module.md` |
| config | Loads declarative config definitions from module `config/` directories: each definition names a file in `ß.CFG`, which is read at boot (or created as a … | `@boilerplate-loaders/config/module.md` |
| fun | Loads synchronous utility functions from module `fun/` directories into `ß.fun.<module>.<name>()` and the module context as `this.fun.<name>()`. | `@boilerplate-loaders/fun/module.md` |
| hooks | Scans every module's `hooks/` directories (plus thread/role variants) and registers each file's default export as a handler, so `await ß.hooks.<name>(...args)` … | `@boilerplate-loaders/hooks/module.md` |
| rpc | Loads `rpc/` handler directories and exposes them as `ß.rpc.<module>.<name>` accessors that route calls between threads via peer-to-peer ZeroMQ Request/Reply … | `@boilerplate-loaders/rpc/module.md` |
| run | Loads async procedures from module `run/` directories (and `run@<thread>` / `run@<role>` variants) into the global `ß.run.<module>.<procedure>` namespace and … | `@boilerplate-loaders/run/module.md` |
| selftest | Loads regression tests from module `selftest/` directories into the per-thread `ß.selftest` registry. | `@boilerplate-loaders/selftest/module.md` |
| store | Publishes each module's `store/` files as state-management functions under `ß.store.<module>.<storeName>` and on the owning module's context as … | `@boilerplate-loaders/store/module.md` |
| timers | Fires the `ß.hooks.second`, `ß.hooks.minute`, `ß.hooks.hour` and `ß.hooks.day` hook chains at the top of each wall-clock second, minute, hour and day (local … | `@boilerplate-loaders/timers/module.md` |
| vue-linker | Builder-thread module loader that finds a `vue.sh` script in each module root, symlinks it into `$VAR/vue/`, and publishes the npm packages it declares as … | `@boilerplate-loaders/vue-linker/module.md` |

## @codepad-modules

Codepad-specific modules providing collaborative code editing, file management, workspace organization, and project utilities.

Documentation: `@codepad-modules/documentation.md`

| Module | Description | Path |
|--------|-------------|------|
| basicauth | The authentication gate for the codepad server. | `@codepad-modules/basicauth/module.md` |
| codemirror | Frontend Vue plugin compound that registers `vue-codemirror` globally via `app.use`, so `<codemirror>` is available app-wide with default options … | `@codepad-modules/codemirror/module.md` |
| codepad | The client-side entry for the codepad editor: mounts a loading screen, then swaps in the main `Codepad.vue` app once the socket connection is established, … | `@codepad-modules/codepad/module.md` |
| codepad-thread | Declares two server threads: `codepad` (the editor web server) and `mcp` (the MCP endpoint). | `@codepad-modules/codepad-thread/module.md` |
| files | Watches each project root with `inotifywait` and maintains an in-memory `Map` of absolute path to metadata (editable, readonly, realpath, shell-script … | `@codepad-modules/files/module.md` |
| filetree | Server-side create/rename/copy/delete/paste plus upload and download endpoints for the workspace file tree, keeping the `files` registry and `workspaces` state … | `@codepad-modules/filetree/module.md` |
| formatter | Formats a file's content with Prettier, selecting the parser from the file extension. | `@codepad-modules/formatter/module.md` |
| git | Socket-driven Git dialog that lists a file's commit history, shows the diff for a chosen commit, and restores a pad to a historical revision. | `@codepad-modules/git/module.md` |
| init-codepad | Supplies the codepad application's boilerplate constants: disables multilanguage and sets `SERVER_PORT` (9001). | `@codepad-modules/init-codepad/module.md` |
| logs | Watches each project's log file and streams its tail (ANSI escape codes converted to HTML) to the sockets viewing that project. | `@codepad-modules/logs/module.md` |
| pad | Real-time multi-user editing of a single file, backed by a server-side `Pad` per file that tracks an append-only update log and rebases concurrent edits. | `@codepad-modules/pad/module.md` |
| presence | Tracks which users are connected, which pad each has open, and their cursor/selection, then broadcasts that awareness so every client can render remote … | `@codepad-modules/presence/module.md` |
| projects | Discovers `*-project` directories under `ß.PROJECTSDIR` (default `/srv`) and boots file watching for each on startup. | `@codepad-modules/projects/module.md` |
| search | Socket-driven search: filename search (`find` piped to `grep`), content search (`grep`), and an out-of-process regex replace that writes back through the pad … | `@codepad-modules/search/module.md` |
| terminal | Server-owned pseudo-terminals whose lifecycle is decoupled from any socket: detaching (or disconnecting) leaves the shell running, and a reconnecting client … | `@codepad-modules/terminal/module.md` |
| toolbar | Socket handler that executes a project's `.sh` toolbar scripts on demand and streams the ANSI-converted output back to the client. | `@codepad-modules/toolbar/module.md` |
| usagelog | Counts socket activity per user and project in memory, flushes the counts to monthly log files, and aggregates daily human-readable summaries. | `@codepad-modules/usagelog/module.md` |
| workspaces | Per-workspace state — the open file, cursor line, expanded folders, current selection, and bottom-panel tab — that is shared across all clients viewing that … | `@codepad-modules/workspaces/module.md` |

## @vue-modules

Documentation: `@vue-modules/documentation.md`

| Module | Description | Path |
|--------|-------------|------|
| boilerplate | Provides build-injected constants and global debug utilities for the Vue client. | `@vue-modules/boilerplate/module.md` |
| builder | Defines the builder thread for Vue/Vite build processes. | `@vue-modules/builder/module.md` |
| context-menu | Provides a custom right-click context menu with directive-based registration and composable API. | `@vue-modules/context-menu/module.md` |
| keyboard | Text-matching keyboard control system activated by double-pressing Ctrl/Cmd. | `@vue-modules/keyboard/module.md` |
| npm | NPM dependency installation and version-drift watch for the Vue build process. | `@vue-modules/npm/module.md` |
| pinia | Creates and installs the Pinia instance as a Vue plugin. | `@vue-modules/pinia/module.md` |
| splitpanes | Wraps the `splitpanes` npm package and registers its components globally for Vue. | `@vue-modules/splitpanes/module.md` |
| vite | Vite-powered build system for Vue applications. | `@vue-modules/vite/module.md` |
| vue | Vue 3 component discovery and registration. | `@vue-modules/vue/module.md` |
| vue-router | Automatically builds Vue Router routes from component metadata, supporting nested hierarchies and query-as-props. | `@vue-modules/vue-router/module.md` |
| vuetify | Initializes and configures Vuetify 3 as the UI component library for the Vue application. | `@vue-modules/vuetify/module.md` |
| vuetify-button-components | Globally registered button components built on Vuetify's `v-btn`. | `@vue-modules/vuetify-button-components/module.md` |
| vuetify-themes | Defines multiple Vuetify themes and provides UI components for theme switching. | `@vue-modules/vuetify-themes/module.md` |

## @installation-modules

Documentation: `@installation-modules/documentation.md`

| Module | Description | Path |
|--------|-------------|------|
| certificates | Generates a self-signed RSA-2048 X.509 certificate (CN=localhost, O=Boilerplate, C=HU, valid 3650 days) into `<project-root>/cert/` as `localhost.key` (mode … | `@installation-modules/certificates/module.md` |
| nodejs | Installs Node.js on the host system: the auto-invoked path installs nvm plus the latest upstream Node.js for the framework runtime user, and an optional script … | `@installation-modules/nodejs/module.md` |

## @system-modules

Documentation: `@system-modules/documentation.md`

| Module | Description | Path |
|--------|-------------|------|
| cli | External CLI access to running threads via Unix domain sockets. | `@system-modules/cli/module.md` |
| documentation | Extracts documentation from source code and module.md files, generates browsable HTML and markdown output. | `@system-modules/documentation/module.md` |
| mcp-server | Core MCP (Model Context Protocol) server exposing the `ß.aid` tool surface over an HTTP Streamable transport. | `@system-modules/mcp-server/module.md` |
| namespace-scan | Static AST scan of the whole backend source that builds the cross-module dependency graph and enforces the two closed-namespace invariants at boot: no bare … | `@system-modules/namespace-scan/module.md` |
| selftest-cli | Hosts the `selftest` CLI command (and its help) so any thread can run its registered selftests on demand — in **development and production alike**. | `@system-modules/selftest-cli/module.md` |

## @fastify-modules

Documentation: `@fastify-modules/documentation.md`

| Module | Description | Path |
|--------|-------------|------|
| fastify | Creates the Fastify HTTPS server in every thread with the `servers` role, runs all modules' `fastify` (plugin) and `route` hooks against it, installs the … | `@fastify-modules/fastify/module.md` |
| index | Serves the language-specific Vue SPA `index.html` from an in-memory per-language cache through a catch-all `GET *` route, and serves the build's static assets … | `@fastify-modules/index/module.md` |
| session | Cookie-based session handling for all `servers` threads: a signed session cookie named `ß.STARTER` on the shared domain `.${ß.HOSTNAME}`, backed by a MongoDB … | `@fastify-modules/session/module.md` |
| socketio | Creates the Socket.IO server on top of the Fastify HTTP server, authenticates each incoming socket through the `socket` hook, attaches the decrypted session to … | `@fastify-modules/socketio/module.md` |
| socketio-client | Browser-side Socket.IO connection layer for Vue builds: one singleton socket per page, app mount/unmount tied to the server's init protocol, reactive … | `@fastify-modules/socketio-client/module.md` |

