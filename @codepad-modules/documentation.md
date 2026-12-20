# @codepad-modules Documentation

> **Execution environment:** This checkout is source for editing and offline
> checks. The framework and applications must not be started in the authoring
> container. Live Codepad, MCP, logs and verification belong to the selected
> devstage/production deployment. Runtime `localhost` references below describe
> the deployed process host. Use the application's own deployment mapping;
> see `/srv/v4-devel/@boilerplate/documentation/deployment-environments.md`.

Codepad-specific modules providing collaborative code editing, file management, workspace organization, and project utilities.

## Overview

The `@codepad-modules` collection contains all the core functionality for the Codepad collaborative web-based code editor. These modules handle:

- **Authentication** - User login via HTTP Basic Auth against `config/users.json` or per-user SHA-512 `.hash` files, IP-based auto-login, and a login log
- **File Management** - Real-time file system monitoring, file tree display, upload/download
- **Collaborative Editing** - Multi-user code editing with CodeMirror 6 and the collab protocol
- **Collaborative Awareness** - Live cursors, selections, and online-user presence
- **Workspace Management** - Project organization, open files, folder expansion, shared bottom-panel tab
- **Search & Replace** - Content and filename search across projects
- **Version Control** - Git history viewing, diff display, and file restoration
- **Terminals** - Persistent server-side PTY sessions streamed to the browser
- **Usage Tracking** - User activity logging and reporting

## Module Summary

| Module | Description |
|--------|-------------|
| [basicauth](#basicauth) | HTTP Basic Authentication with two credential sources, IP auto-login and a login log |
| [codepad](#codepad) | Main Vue application entry point and build configuration |
| [codepad-thread](#codepad-thread) | Thread configuration for the codepad and mcp processes |
| [codemirror](#codemirror) | CodeMirror 6 editor Vue plugin setup |
| [files](#files) | File system monitoring and registry using inotifywait |
| [filetree](#filetree) | File operations (create, rename, copy, delete, upload, download) |
| [formatter](#formatter) | Code formatting with Prettier |
| [git](#git) | Git history, diff, and file restoration |
| [init-codepad](#init-codepad) | Boilerplate configuration for codepad deployment |
| [logs](#logs) | Project log file monitoring and display |
| [pad](#pad) | Collaborative code editing with CodeMirror collab protocol |
| [presence](#presence) | Collaborative awareness: cursors, selections, online users |
| [projects](#projects) | Project discovery and initialization |
| [search](#search) | Content and filename search with grep/find |
| [terminal](#terminal) | Persistent PTY terminal sessions streamed over Socket.IO |
| [toolbar](#toolbar) | Toolbar button actions (shell script execution) |
| [usagelog](#usagelog) | User activity tracking and usage reporting |
| [workspaces](#workspaces) | Workspace state management (open files, folders, tree, active tab) |

Every module now also carries its own `module.md` (purpose, contracts, pitfalls);
this collection doc covers cross-module structure and per-module file maps.

---

## basicauth

HTTP Basic Authentication module with two credential sources, IP auto-login and a login log.

### Files

| File | Description |
|------|-------------|
| `module@servers.mjs` | Exports the composed authenticate hook chain; announces the credential sources at boot step 2000 |
| `ß.USERS_DIR.mjs` | Users root: `<project root>/users` by default, overridden only by `USERS_DIR` in `.env` (via `codepad.mjs`) |
| `config/users.mjs` | Declares `config/users.json` — `{ "users": { "<name>": { "sha512": "<hex>" } \| { "password": "…" } } }` — with its validator |
| `fun/credentials.mjs` | Pure helpers: `sha512Hex`, `isSha512Hex`, `digestsEqual` (constant-time), `parseBasicAuthorization` (first colon), `validUsername`, `safeLogName` |
| `run@servers/verifyCredentials.mjs` | Config entry first, then `USERS_DIR/<user>/.hash` (SHA-512 hex); consumes `.password` into `.hash`; symlink-safe (realpath root, lstat dir, `O_NOFOLLOW` files) |
| `run@servers/logLogin.mjs` | One record per attempt: `msg`/`ntc` line plus `userlog/logins/<YYYY-MM>.log` JSON line; allow-listed fields, never a password |
| `run@servers/announceCredentialSources.mjs` | Boot line naming the users root, its existence, the config entry count and migration hints |
| `hooks@servers/authenticate.devel.mjs` | Index 10: development auth in DEV mode, only with `ALLOW_DEVEL_LOGIN=1` |
| `hooks@servers/authenticate.credentials.mjs` | Index 20: the two credential sources through `verifyCredentials`; advisory `reason` on failure |
| `hooks@servers/authenticate.usersdir-ipauth.mjs` | Index 30: auto-auth by IP match in `USERS_DIR/<user>/.ip` |
| `hooks@servers/route.basicauth.mjs` | Fastify onRequest hook implementing the Basic Auth flow and recording HTTP attempts |
| `hooks@servers/socket.authenticate.mjs` | Socket.IO auth flag; records IP admissions and refused connections |
| `selftest@servers/*.mjs` | Eight regression suites (sources, devel login, logging, route, socket, users root, exclusion probes) |

### Authentication Flow

1. Loopback peer → no auth, no record (local MCP)
2. Session already has username → continuation, no record
3. IP auto-login (`.ip` match) → session, success record (source `ip`)
4. No `Authorization` header → 401 challenge (not an attempt)
5. Parse Basic credentials (first colon) → validate through the chain: config entry if the name is defined there, else the userdir; `devel` and `ip` independently
6. Session is written only for the CLAIMED username; every credentialed request is recorded as success or failure

The users root defaults to `<project root>/users`; `.gitignore` (`/users`) and `deploy.sh` (`--exclude='/users'`) keep it out of commits and deploys as a directory or a symlink. Migration from the former `/srv/users`, the config schema, the `.password` provisioning flow and the log format are in `basicauth/module.md`.

---

## codepad

Main Codepad Vue application entry point.

### Files

| File | Description |
|------|-------------|
| `vue/index.mjs` | Vue app initialization - shows loading screen, then mounts Codepad after socket connection |
| `hooks/builds.codepad.mjs` | Build hook registering the codepad build with access conditions |

---

## codepad-thread

Thread configuration for the Codepad server process **and** the MCP thread.

### Files

| File | Description |
|------|-------------|
| `threads.mjs` | Defines the `codepad` thread (servers role, `Ⓒ` prefix, port 443 in dev / `PORT`\|\|9001 in prod) and the `mcp` thread (servers role, `Ⓜ` prefix, TLS off, port 7900 in dev / `MCP_PORT`\|\|7901 in prod) |

---

## codemirror

CodeMirror 6 integration for Vue.

### Files

| File | Description |
|------|-------------|
| `vue/main-compounds/codemirror.mjs` | Registers vue-codemirror globally with default options |

---

## files

File system monitoring and in-memory file registry.

### Files

| File | Description |
|------|-------------|
| `module@servers.mjs` | Exports the filesEvent hook chain for file system events |
| `ß.READONLY.mjs` | Global read-only mode flag (default: false) |
| `hooks@servers/files.event.mjs` | Base hook for file events (placeholder for subscribers) |
| `run@servers/load.mjs` | RPC to load and watch a project directory using inotifywait |
| `store@servers/Files.mjs` | In-memory file/directory registry with metadata tracking |

### Store Exports

- `entries` - Map of absolute paths to file metadata
- `createFile`, `modifyFile`, `deleteFile`, `updateFile`, `attribFile` - File operations
- `createDirectory`, `deleteDirectory`, `attribDirectory` - Directory operations
- `getTree` - Hierarchical file tree for display
- `get` - Metadata for a specific file
- `validatePath` - Confine a client-supplied path to the registered roots
- `rescan` - Force a full re-registration of a root (used by the filetree reload)
- `write` - Record a self-written file's hash so its own inotify echo isn't treated as an external edit

`deleted` is also exported but currently has no callers.

### File Metadata

```javascript
{
  editable: true,     // Non-binary file
  readonly: true,     // No write permission
  realpath: "/...",   // Symlink target (present only when the entry path is a symlink)
  file: true,         // Is regular file
  dir: true,          // Is directory
  shell: true,        // Executable .sh with CODEPAD properties
  excluded: "/runtime", // Directory matched by an exclusion rule: shown, content never indexed
}
```

Symlinks are detected via `realpath` differing from the entry path; there is no
boolean `symlink` flag (the registry stats through symlinks).

### Pitfalls

- One exclusion rule list: `Files.exclusion()` / `Files.exclusionPattern()` in
  `store@servers/Files.mjs` (`ß.BANNEDDIRS`, fallback `ß.BANNED_DIRECTORIES`, added to the
  defaults) feeds the initial scan, the inotifywait exclude pattern and `rescan`. Bare names match
  at any depth; `/name` only at a project's top level (canonical parent is a project root).
  Excluded directories stay in the tree flagged `excluded` (icon `mdi-folder-hidden`) but their
  content is never indexed, watched or expanded.

---

## filetree

File operations and UI for the file tree component.

### Files

| File | Description |
|------|-------------|
| `module@servers.mjs` | Exposes Workspaces store, Files store, and pad write |
| `fun/confineToRoot.mjs` | Path-confinement guard (`path.resolve` + prefix check against the workspace root) |
| `hooks@servers/route.download.mjs` | `/download` endpoint - serves prepared temp files, deletes after fetch |
| `hooks@servers/route.upload.mjs` | `/upload` endpoint - multipart file/folder upload |
| `run@servers/copy.mjs` | Copy file/directory to a new location |
| `run@servers/download.mjs` | Prepare file/folder for download (zip if folder) |
| `run@servers/newDir.mjs` | Create new directory |
| `run@servers/newFile.mjs` | Create new empty file |
| `run@servers/paste.mjs` | Paste clipboard content as a new file |
| `run@servers/remove.mjs` | Delete file/directory recursively |
| `run@servers/rename.mjs` | Rename/move file or directory |
| `socket/FileDialog.mjs` | Socket handler exposing file operations |
| `socket/Subtree.mjs` | Socket handler for openfile/opendir actions |

### Pitfalls

- All write handlers must confine client paths under the workspace root. `fun/confineToRoot.mjs`
  is the shared guard, but several handlers still inline their own `resolve`+prefix check —
  a new handler that forgets confinement is a path-traversal risk.

---

## formatter

Code formatting with Prettier.

### Files

| File | Description |
|------|-------------|
| `run@servers/prettier.mjs` | Format code - JS/TS, Vue SFC, HTML, CSS/SCSS/LESS, JSON, YAML, Markdown, GraphQL |

### Configuration

- Tab width: 4 spaces
- Print width: 180 characters
- Semicolons: enabled
- JSX brackets: same line

### Pitfalls

- A `svelte` parser is mapped in `prettier.mjs`, but `prettier-plugin-svelte` is **not**
  installed and no `plugins` array is passed, so formatting a `.svelte` file throws
  `Couldn't resolve parser "svelte"`. Svelte is effectively unsupported until the plugin is added.

---

## git

Git integration for version history and file restoration.

### Files

| File | Description |
|------|-------------|
| `module@servers.mjs` | Exposes Workspaces, Files, Pads stores and pad write (Files is imposed but currently unused) |
| `run@servers/Operations.mjs` | Git operations - `getFileHistory`, `getFileDiff` |
| `run@servers/diff.mjs` | Line-based diff using the `diff` library |
| `socket/GitDialog.mjs` | Socket handler for history, diff, restore operations |

### Socket Events

- `history` - Get commit log for a file
- `diff` - Get diff between two commits
- `restore` - Revert file to a historical version (updates Pad content)

Git commands are run via `execFile`/`spawn` with **argument arrays** (no shell), and
commit hashes are validated, so there is no shell-injection surface.

### Pitfalls

- `getFileHistory` splits `git log` stdout on newlines without guarding the empty case,
  so a file with no history yields one blank phantom entry.

---

## init-codepad

Boilerplate configuration for Codepad.

### Files

| File | Description |
|------|-------------|
| `boilerplate.mjs` | Configuration: port 9001, multilanguage off (users root and session store live elsewhere) |

---

## logs

Project log file monitoring and real-time display.

### Files

| File | Description |
|------|-------------|
| `module@servers.mjs` | Empty — projects are registered via the `projectLoaded` hook (dependency-cycle break) |
| `ß.PROJECTLOG.mjs` | Project log path getter (from `config/logfile.json`; default `/project.log`) |
| `config/logfile.mjs` | Declares the `logfile.json` config (default `projectlog: /project.log`) |
| `hooks@servers/files.event.mjs` | Triggers a log update on file-modify events |
| `hooks@servers/projectLoaded.logs.mjs` | Subscribes to `projectLoaded` to start tracking a project's log |
| `run@servers/tail.mjs` | Read last N lines from the log file (default: 1000) |
| `socket/store.mjs` | Socket handler for log initialization |
| `store@servers/Logs.mjs` | Follows root project.log through symlink rotation; falls back to var/project.log for legacy projects |
| `fun/ansiToHtml.mjs` | ANSI escape code to HTML conversion |
| `vue/store.mjs` | Pinia store for client-side log display |

---

## pad

Collaborative code editing with CodeMirror 6 collab protocol, plus file preview and MCP tools.

### Files

| File | Description |
|------|-------------|
| `module@servers.mjs` | Exposes Files, Workspaces, Projects, prettier |
| `hooks@servers/files.server-side-edit.mjs` | Detect server-side file edits for sync |
| `hooks@servers/route.srv.mjs` | Mark `/srv/` requests for static serving |
| `hooks@servers/route.preview.mjs` | `/preview` route serving raw file bytes for the preview panes |
| `run@servers/read.mjs` | Read file content (normalizes line endings) |
| `run@servers/write.mjs` | Write file with a debounce queue (empty content unlinks the file) |
| `fun/askThread.mjs` | Cross-thread IPC request/response helper (used by the MCP aids) |
| `socket/CodemirrorPad.mjs` | Collab protocol: getDocument, pushUpdates, pullUpdates |
| `socket/Pad.mjs` | File operations: get/set document, prettier, run scripts |
| `store@servers/Pads.mjs` | Pad instance management, keyed by realpath |
| `class/Pad.mjs` | Server-side collab class with version tracking |
| `aid@mcp/*.mjs` | MCP tools: getWorkspaces, getOpenPads, getPadContent, openPad, cursorPosition, toggleFolder |
| `vue/CodemirrorPad.vue`, `vue/collabExtension.mjs` | Client editor + collab sync |
| `vue/MarkdownPreview.vue` | Markdown preview (marked → DOMPurify-sanitized → rendered) |
| `vue/HtmlPreview.vue` | HTML preview inside a sandboxed `<iframe>` (opaque origin) |
| `vue/ImagePreview.vue`, `vue/VideoPreview.vue` | Image/video preview panes |
| `vue/codemirrorExtensions.mjs`, `vue/eslintConfig.mjs` | Editor setup + in-editor lint config |

### Collab Protocol

1. Client connects → `getDocument` returns version + content
2. Client edits → `pushUpdates` sends changes to the server
3. Server broadcasts → other clients receive a `pullUpdate` event
4. Server rebases concurrent edits using `@codemirror/collab`

### Contracts

- Pads are keyed by the file's **realpath** (`Files.get(pad).realpath`); callers that use
  the `-project` alias must resolve to the realpath first or the pad won't be found.
- Preview panes render untrusted, collaborator-authored file content, so they are hardened:
  Markdown is DOMPurify-sanitized and HTML is isolated in a sandboxed iframe.

---

## presence

Collaborative awareness — live cursors, selections, and the online-user list.

### Files

| File | Description |
|------|-------------|
| `module@servers.mjs` | No exports (presence state lives in its own store) |
| `socket/Presence.mjs` | Socket handler: join/leave, cursor/selection updates, follow |
| `store@servers/Presence.mjs` | Per-workspace presence state (users, colors, cursors) |
| `hooks@servers/socket.presence-disconnect.mjs` | Clears a socket's presence on disconnect |
| `vue/CollaboratorsPanel.vue`, `vue/store.mjs` | Collaborator list UI + client presence store |

---

## projects

Project discovery and initialization.

### Files

| File | Description |
|------|-------------|
| `module@servers.mjs` | Loads projects and, at boot step 2000, watches each root and fires the `projectLoaded` hook |
| `ß.PROJECTSDIR.mjs` | Base directory for projects (default: `/srv`) |
| `store@servers/Projects.mjs` | Auto-discovers `*-project` directories |

### Store Exports

- `load` - Scan the directory for projects
- `getRoot` - Get a project's root path
- `list` - Get all project names

Projects does not directly wire up workspaces/logs; it announces each loaded project via the
`projectLoaded` hook, which the `workspaces` and `logs` modules subscribe to (this inverts what
would otherwise be a dependency cycle).

---

## search

Content and filename search across projects.

### Files

| File | Description |
|------|-------------|
| `module@servers.mjs` | Exposes Workspaces store, pad write, and the Pads store (`store.Pads`) |
| `run@servers/contentsearch.mjs` | Grep-based content search (fixed-string, whole-word; 11s timeout) |
| `run@servers/filenamesearch.mjs` | Find+grep filename search |
| `run@servers/replace.mjs` | Search and replace in a file |
| `socket/SearchReplace.mjs` | Socket handler for search/open/replace |

Content search excludes common directories (`.git`, `node_modules`, `var`, `cert`, `build`, `log`, …).

### Pitfalls

- Content search matches with grep **fixed-string, whole-word** semantics (`-F -w`), but
  `replace.mjs` compiles the same term as a **case-insensitive regex** (`new RegExp(search, "gi")`).
  What the search preview shows and what replace rewrites can therefore differ (e.g. searching
  `cat` previews whole words but replace also hits the substring in `category`).
- `contentsearch.mjs` accumulates grep stdout without a size cap.

---

## terminal

Persistent server-side PTY terminal sessions, streamed to the browser over Socket.IO.

### Files

| File | Description |
|------|-------------|
| `module@servers.mjs` | Exposes the TerminalSessions store |
| `ß.TERMINAL_DIR.mjs` | Directory for per-session mirror logs (under `var/`) |
| `socket/Terminal.mjs` | Socket handler: attach/detach/write/resize/destroy/setTitle/list/get/pull |
| `store@servers/TerminalSessions.mjs` | node-pty session registry; attach hands out the screen snapshot |
| `store@servers/TerminalScreen.mjs` | Headless xterm copy of a session and the snapshot that restores it in a fresh viewer |
| `hooks@servers/disconnect.hook.mjs` | Detaches a socket's viewers on disconnect |
| `vue/BottomPanel.vue` | Unified bottom panel: Logs tab + terminal tabs (the live UI) |
| `vue/Terminal.vue` | xterm.js terminal component |

### Contracts

- Sessions are identified `<workspace>:term:N` and are **workspace-scoped**; they survive
  browser disconnect and can be re-attached on reload.
- A re-attaching client gets a snapshot of a server-side headless xterm (screen, 1000 lines of
  scrollback, cursor, modes), not a raw output tail — see the terminal `module.md`.
- The selected bottom-panel tab is shared collaborative state (see [workspaces](#workspaces) `activeTab`).

### Pitfalls

- `vue/store.mjs` and `vue/TerminalPanel.vue` are **dead** — superseded by `BottomPanel.vue`
  (which duplicates their logic). `vue/store.mjs` even emits a `create` event the server does not handle.
- `TerminalSessions.mjs` hardcodes `CODEPAD_MCP` to `https://localhost:7901/mcp`, but the mcp
  thread runs TLS-off on port 7900 in dev — wrong scheme/port outside prod.

---

## toolbar

Toolbar button actions for shell script execution.

### Files

| File | Description |
|------|-------------|
| `module@servers.mjs` | Exposes Workspaces, Files, and Projects stores |
| `socket/Toolbar.mjs` | Execute bash scripts in the project context |

### Environment Variables

Scripts receive:
- `USER_NAME` - Current username
- `WORKING_DIRECTORY` - Project root path

### Pitfalls

- The spawn passes `env: { USER_NAME, WORKING_DIRECTORY }`, which **replaces** `process.env`
  entirely — scripts inherit no `PATH`/`HOME`/etc. (unlike the other modules' spawns).

---

## usagelog

User activity tracking and usage reporting.

### Files

| File | Description |
|------|-------------|
| `hooks@servers/day.summary.mjs` | Daily hook to generate a usage summary |
| `hooks@servers/minute.trigger.mjs` | Minute hook to flush usage counts to disk |
| `hooks@servers/socket.usagelog.mjs` | Track activity on any socket event |
| `run@servers/summary.mjs` | Aggregate usage by day/hour, count "full hours" |
| `store@servers/Usagelog.mjs` | In-memory activity counter per user/project |

### Log Structure

```
userlog/
  projects/
    <project>/
      <username>/
        2024-01        # Monthly log: timestamp + operation count per line
  2024-01-15.txt       # Daily summary report
```

### Pitfalls

- `summary.mjs` derives the month to read from `new Date()` (now), not from its `date`
  argument (used only for the output filename), so the daily summary can read the wrong
  month at month boundaries.

---

## workspaces

Workspace state management for the UI, shared across all clients viewing a workspace.

### Files

| File | Description |
|------|-------------|
| `module@servers.mjs` | Exposes Projects, Files, and Logs stores |
| `config/layout.mjs` | Declares `config/workspace-layout.json` (default `{ main: 80, side: 20 }`; set `main: 0` for a full-screen bottom/terminal panel) |
| `hooks@servers/files.event.mjs` | Broadcast workspace updates on file events (debounced) |
| `hooks@servers/socket.ephemeral.mjs` | Cleanup ephemeral workspaces ~6min after disconnect |
| `hooks@servers/projectLoaded.workspaces.mjs` | Subscribes to `projectLoaded` to register a project's default workspace |
| `socket/store.mjs` | Socket handler: init, add, select, remove, open, toggle, setActiveTab, update, reload, reloadAll |
| `store@servers/Workspaces.mjs` | Workspace state (pad, subdirs, selection, activeTab) |
| `vue/store.mjs` | Pinia store for client-side workspace state |

### Workspace State

```javascript
{
  name: "workspace-name",
  project: "project-name",
  root: "/srv/project-name",
  pad: "relative/path/to/file.js",          // Currently open file
  line: 42,                                  // Cursor line
  subdirs: Set(["src", "src/components"]),   // Expanded folders
  selection: { file: "..." } or { folder: "..." },
  activeTab: "logs",                         // Shared bottom-panel selection ("logs" or "<ws>:term:N")
  ephemeral: true,                           // Auto-cleanup workspace (from clone)
}
```

### Socket Events

- `init` - Get username, workspaces, projects
- `add` - Create a new workspace
- `select` - Switch to a workspace
- `remove` - Delete a workspace
- `open` - Open a file in the workspace
- `toggle` - Expand/collapse a folder
- `setActiveTab` - Set the shared bottom-panel tab (validated to `logs` or `<workspace>:term:N`)
- `update` / `reload` / `reloadAll` - Rebroadcast / rescan workspace state
