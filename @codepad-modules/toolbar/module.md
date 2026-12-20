# toolbar - Runs registered project shell scripts from toolbar buttons

Socket handler that executes a project's `.sh` toolbar scripts on demand and streams the ANSI-converted output back to the client. Uses the `Files`, `Workspaces`, and `Projects` stores to authorize and locate the script.

## Contracts

- The Home button opens the Workspaces page. Its context menu also offers **Open in new tab** for the same page.
- **Only registered shell scripts run.** The requested action is resolved to an absolute path and passed through `Files.validatePath(..., projectRoots)`; anything outside a project boundary is `REJECTED`. The resolved file must also have `entry.shell === true` in the `Files` registry (an executable `.sh` with CODEPAD properties) or it is `REJECTED`. There is no arbitrary-command path.
- **Bounded execution.** Runs `timeout 30s /bin/bash <script>` with a 31s node-level backstop, a 1 MiB in-heap output cap (kills the child on overflow), and SIGTERM-on-client-disconnect. Output is converted ANSI→HTML via `ansi_up` before return.
- **Every starter icon carries an identification-only context menu.** `vue/Toolbar.vue` registers the framework's `v-cmd` directive on a `<span class="starter">` wrapping each starter button, so right-clicking an icon names the script instead of falling through to the plugin's `{ label: "Refresh" }` default. Row 1 is always the filename (falling back to `mdi-script-text-outline` when the entry has no usable `icon`); row 2 is the script's declared `# CODEPAD cmd:` text, and is omitted entirely when the entry has no `cmd` or its value is empty. (Beware: a value-less header line usually does not produce an empty value — see the files module's pitfall on the parser's newline-crossing `\s*`.) The rows carry no `onClick` — identifying the script is the whole feature.
- **The menu reads the LIVE entry, not the mount-time snapshot.** `tools` is a `toRaw(Workspace.tree())` copy taken once at setup and never refreshed. `v-cmd` evaluates its function on right-click, so `starterMenu()` reads `Workspace.tree()[key]` at that moment and a `# CODEPAD cmd:` line added, changed or removed on disk is reflected without a restart or a reload (the fallback chain is live → snapshot → `{}`, so the filename row survives even before the first tree sync). Starter MEMBERSHIP is still the mount-time snapshot: a NEW script, or a newly added `# CODEPAD icon:`, needs a reload to appear as an icon at all.
- **The wrapper is a span, not the button.** `:disabled="tool.clicked"` is set for the whole run of a script and Vuetify's `.v-btn--disabled` carries `pointer-events: none`, so a registration on the button itself would be invisible to the plugin's upward `parentElement` walk exactly while the script is running.

## `# CODEPAD` header block

Executable `.sh` files are parsed by the files store (`^#\s*CODEPAD\s+(\w+):\s*(.*)$`, keys lowercased, the exact tokens `true`/`false` coerced to booleans) and each key lands on the file's registry entry. Any key parses; these are the ones the toolbar reads:

| Header | Effect |
|---|---|
| `# CODEPAD icon: <mdi-name>` | Required to appear in the toolbar at all — a starter is `shell === true && icon`. Also the icon of the menu's filename row. |
| `# CODEPAD popup: <true\|false>` | Whether the output dialog opens after a click. Absent counts as `true`. |
| `# CODEPAD cmd: <text>` | The description shown as the second row of the icon's context menu. Optional; absent means the menu names the filename only. |

Structural registry fields (`file`, `dir`, `shell`, `editable`, `readonly`, `realpath`, `symlink`, `lastWrittenHash`) are NOT header-writable — see the files module.

## Pitfalls

- **The script env REPLACES `process.env`.** The child is spawned with `env: { USER_NAME, WORKING_DIRECTORY }` and nothing else — no inherited `PATH`, `HOME`, or any other variable. Scripts must use absolute paths (or set `PATH` themselves) or bare command names will fail. The launcher itself works only because it invokes `timeout` and `/bin/bash` by absolute path.
- **Three stores, not one.** `module@servers.mjs` imposes `Workspaces`, `Files`, AND `Projects`, and all three are used (`Projects` for the root list, `Files` for `validatePath`/`shell` checks, `Workspaces` for the active root). Docs that say it exposes only `Workspaces` are stale.
