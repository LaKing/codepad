# search - Content and filename search plus regex replace across a workspace

Socket-driven search: filename search (`find` piped to `grep`), content search (`grep`), and an out-of-process regex replace that writes back through the pad layer. All roots are resolved server-side from a workspace name.

## Contracts

- **Root is always server-derived.** Every op resolves the search/write root from `Workspaces.at(workspace).root()`; a client-supplied filesystem path is never accepted as grep's cwd or the write base. An unknown workspace returns empty results / an error.
- **No-shell, no-symlink, `--`-terminated.** External commands run via `spawn` with argument arrays. Content search uses `grep -r` (not `-R`) and filename search uses `find` without `-L`, so an in-workspace symlink cannot read outside the root. Both pass `--` before the search term so a leading-dash term is a literal pattern, not injected flags.
- **Replace is sandboxed.** The client regex runs in a short-lived `timeout -s KILL 10 node -e ...` subprocess (per-line `new RegExp(search,'gi')`), with caps: search ≤ 2000 chars, replace ≤ 100 KB, input file ≤ 20 MB, output ≤ 40 MB. A catastrophic-backtracking pattern is killed by the OS, not the shared event loop. The target is re-confined under root (`path.resolve` startswith check) before any fs access.

## Pitfalls

- **Search preview and Replace use DIFFERENT matching semantics.** Content search is `grep -InrwF` — **fixed string, whole-word**, case-insensitive. Replace compiles `new RegExp(search,'gi')` — **regex, substring, not whole-word**, applied per line. A term that previews as a literal whole-word hit can, on replace, be interpreted as a regex and/or match substrings the preview never showed. Filename search is a third semantics again: `grep -iE` (regex substring). The same input string behaves differently in all three paths.
- **Content/filename search buffer stdout unbounded.** `contentsearch` and `filenamesearch` accumulate all stdout in-heap with only a wall-clock timeout (11s / 30s) and no size cap — a broad match on a large tree grows memory without bound. Only `replace` (and toolbar) cap output.
