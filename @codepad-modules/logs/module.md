# logs - project log file monitoring and real-time display

Watches each project's log file and streams its tail (ANSI escape codes converted to HTML) to the sockets viewing that project.

## Contracts

- `module@servers.mjs` returns an empty object — it exposes no store and imports no other module. Projects are registered into the `Logs` store by the `hooks@servers/projectLoaded.logs.mjs` subscriber, which fires when `projects` announces `ß.hooks.projectLoaded({ project, root })`. This inverts the former projects→logs edge to keep the workspaces/projects/logs dependency cycle broken.
- The logfile path is `path.join(root, ß.PROJECTLOG())`, where `ß.PROJECTLOG()` reads `ß.config.logs.logfile.projectlog` (from `config/logfile.mjs`, default `/project.log`; the old default still resolves to `project.log` first, then `var/project.log`).
- Server broadcasts new content by emitting `logs:store:update` with payload `{ [project]: content }`, only to sockets whose `socket.data.project` matches.
- ANSI→HTML conversion lives in `fun/ansiToHtml.mjs` (uses the `ansi_up` package; rewrites anchors to `target="_blank"`).

## Pitfalls

- Candidate paths are monitored with `fs.watchFile` every second. Following the path through symlinks detects rotation of `runtime/log/current`, replacement, truncation and later creation. Watches are independent of the file-tree exclusion rules. Re-registering a project removes its old watchers.
- Missing logfiles remain watched without a deadline. Legacy `var/project.log` projects switch automatically when their root `project.log` appears. Explicit custom logfile paths remain authoritative.
