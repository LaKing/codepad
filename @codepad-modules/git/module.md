# git - Git version history, diff, and file restoration for pads

Socket-driven Git dialog that lists a file's commit history, shows the diff for a chosen commit, and restores a pad to a historical revision. Backed by `run@servers/Operations.mjs` (git plumbing) and `run@servers/diff.mjs` (line diff via the `diff` library).

## Contracts

- **No-shell git.** Every git invocation uses `execFile` with an argument array (never a shell string), so filenames and hashes cannot inject commands. `getFileDiff` additionally rejects any hash not matching `^[0-9a-f]+\^?$` (hex SHA, optionally one trailing `^` for the parent revspec).
- **Restore cannot wipe on error.** `getFileDiff` returns `null` (not `""`) on any git failure — bad/forged hash, or a commit predating the file. `restore` aborts on `null`/`undefined` and never writes empty content to the live shared doc; only `diff` coalesces `null → ""` (to render the initial revision as fully added).
- **Root confinement.** `history`/`diff`/`restore` derive the workspace root server-side from `Workspaces` and require the pad path to start with `root + "/"`; an out-of-root or forged pad short-circuits instead of reaching git.

## Pitfalls

- **Phantom history entry for files with no history.** `getFileHistory` does `stdout.split("\n").map(...)` with no empty-string guard. A file with no git history returns empty stdout, which splits to `[""]` and yields one bogus entry `{ hash: "", author: undefined, date: undefined, message: undefined }` rather than an empty array. Consumers must filter it.
- **Imposed `Files` store is unused.** `module@servers.mjs` imposes `Files`, but `socket/GitDialog.mjs` only ever uses `Workspaces`, `Pads`, `run.Operations`, and `run.diff`. The `Files` dependency is dead.
