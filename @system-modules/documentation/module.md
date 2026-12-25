# documentation - Auto-Generated Documentation

> **Execution environment:** The source container is for authoring and offline
> checks only. Framework/application startup, restarts, live CLI, selftests,
> database operations and browser verification belong on the selected devstage
> or production host, never in the source container or through a local mount.
> See `@boilerplate/documentation/deployment-environments.md` for host mapping
> and remote execution. Historical local-run examples do not override this rule.

Extracts documentation from source code and module.md files, generates browsable HTML and markdown output.

## Overview

Scans all modules for `@DOC` comments in `.mjs` files and `module.md` content, then combines them into a structured `runtime/application-documentation/DOCUMENTATION.md` and a compact `runtime/application-documentation/documentation.md` index. A dedicated `doctag` thread runs the extraction at startup. Server threads serve the generated output via HTTP routes.

Index descriptions are the **first sentence** of the file's first paragraph (hard-wrapped source lines are joined before truncating at a word boundary), so a description is never cut mid-sentence by a line wrap.

The doctag thread also generates the **ß namespace map** (`runtime/application-documentation/namespace-map.md`): every loader-wired name (`fun/run/store/commands/rpc` items in their callable forms, `this.<kind>.<name>` and `this.ingress(ß.module.<module>).<kind>.<name>`, with the file's named exports except for `commands`; `ß.config/aid`, hooks, timers), core `ß.*` globals, channel handlers, Vue components, collection definitions and seed directories, mapped to source file + scope + `@DOC` line. It is derived from the same directory conventions the loaders use, so it cannot drift. Grep it to find where any name lives.

The doctag thread also runs a **documentation health check**, written to `runtime/reports/doc-drift.md`:
- **Drift**: one `git log` walk maps every path to its last commit time; any `module.md` whose commit trails its module's newest non-markdown code commit by more than 30 days is flagged (`ntc` lines + report). Drift does not prove a doc wrong; it marks where to look first.
- **@DOC coverage**: `.mjs` files whose first 3 lines do not open (after an optional shebang and blank lines) with a `//` or `/* */` comment holding `@DOC` (excluding `node_modules/` and `documents/` seeds), plus any path the scan could not read. Here it is advisory; the same rule (`uncoveredFiles`, a named export of `run/checkDocCoverage.mjs`) fails offline in `@boilerplate/tooling/check-doc-coverage.mjs`, so the section is normally empty.

The doctag thread also runs the **skill linker**: modules own shared Claude Code and Codex
skills as `<module>/skills/<skill-name>/SKILL.md` (frontmatter `name` must equal
the directory name), and `run/syncSkills.mjs` projects each source into
both `.claude/skills/<skill-name>/` and `.agents/skills/<skill-name>/` as generated copies carrying an
`@generated skill-linker` marker after the frontmatter (Claude Code's skill
discovery does not follow symlinks, so copies are used). Edit the module
source, never the copy — the next doctag run overwrites it. In a source container, where
doctag never runs, `@boilerplate/tooling/sync-skills.mjs` runs the same linker. Generated copies
whose source vanished are removed; entries in either destination without the marker
are hand-authored and never touched (a name clash with one is reported and the
source is skipped only in that destination). Files and symlink entries are also
preserved as user-owned. Reports include per-destination results under `targets`
and aggregate unique skill names for existing callers. Skill names are globally unique across modules — the
sort-first source wins, the rest are reported as errors. A `selftest@worker`
test asserts structural validity (frontmatter, name match, uniqueness, no
shadowing) via the linker's `dryRun` mode. Filesystem regressions also cover both
destinations, updates, idempotence, orphan cleanup, and preservation of user skills.

Generated copies belong only in git-ignored paths: the project `.gitignore` ignores
`/.claude/skills/` and `/.agents/skills/`. When `cwd` or a parent holds a `.git`
entry, the linker writes or removes a skill's files (for an empty skill, its
`SKILL.md` path) only if every one is untracked and git-ignored. Otherwise that
skill is blocked in that destination and reported: a tracked path (`… is tracked
in git …`), a path that is not ignored (`… add <target>/ to .gitignore`), or a Git
command that fails inside the work tree (`cannot verify git status` / `ignore
rules`; nothing is written — a broken repository fails closed). The same check
guards orphan removal. Other skills and the other destination continue. Without
any `.git` entry (deployments) there is no Git check. A copy that is already
tracked stays blocked until an operator untracks it, keeping the file:
`git rm -r --cached .claude/skills/<skill-name>` (likewise under `.agents/skills`);
the linker never runs Git commands that change the index.
`selftest@worker/skill-linker-git.mjs` (audit 468) pins this in throwaway
repositories: ignored destinations are written and stay untracked, a tracked copy
is not rewritten while the untracked destination still syncs, an unignored
destination is not written, a tracked orphan is not removed, a broken `.git`
blocks, and the project's own `.gitignore` covers both destinations.

## Thread

Defines the `doctag` thread (logging prefix: `D`) with the `documentation` role. This thread runs the extraction engine on startup and writes output files, in boot step 9000 (not in module init, see Pitfalls).

## HTTP Routes (server threads)

| Route | Format | Description |
|-------|--------|-------------|
| `/documentation.html` | HTML | Full generated documentation |
| `/documentation.md` | Markdown | Raw markdown documentation |
| `/manual-{lang}.html` | HTML | Per-language manual from `@{LANG}` tags, as stored by the last full production release (see "Manual") |
| `/changelog.txt` | text | The framework changelog, newest first, under a version banner (logged-in users) |

The changelog is read lazily: the route is registered at boot, and each servers thread reads the directory on its first logged-in request, after the session guard. Concurrent first requests share one read. A successful read is kept for the thread's life; a failed one is reported once per attempt by the route's own error line, answered with HTTP 500 and retried on the next request. A missing changelog directory is no failure: it reads as an empty changelog.

## Manual

The manual is built **only by a full production release**, never at a boot or on a request, on any environment.

- **When and where it is built.** `deploy-release.sh` passes an explicit `build_manual` argument to its remote step (set when the target's `project.service` has `NODE_ENV=production` in its `Environment`, whatever the deployment is called; no other script sets it). A mode set through an EnvironmentFile, or a drop-in using one, is not resolved. As its very last step, after the forced builder completed and the final readiness check, it runs the worker's CLI command `build-manual` (`hooks@worker/clicmd.build-manual.mjs` → `run@worker/buildManual.mjs`), once per release. It extracts every language of `ß.LANGUAGES` with `run@worker/extractManual.mjs`, which needs a booted module manager and is loaded on the worker only, so no servers thread can call it.
- **Where it is stored.** `runtime/application-documentation/manual/manual-<lang>.html`, one file per language: instance state, not in the source tree or the release image. Each language is written into a temporary file of the build's own in the same directory (exclusive create, a name holding the PID and random bytes; on a name collision another name is tried) and renamed over `manual-<lang>.html` only once complete, so a reader sees the old file or the new one, never part of one (`include/manualStore.mjs`). Languages are published one by one: a failed language keeps its stored file and the others still go ahead, so after a failure some languages may be new and others old; the command lists every built and failed language, says that they are mixed, and exits 1, and the release prints `Manual build FAILED` with a note that the deployment itself succeeded, and ends with `manual=failed` on its `Deployment complete` line; nothing is rolled back or stopped. On a failure the build removes only the temporary files it created itself; nothing deletes a file the build did not create, and there is no lock: overlapping builds each publish complete files and the later rename wins. A build that is killed mid-write may leave its `.manual-<lang>.html.<pid>-<random>.tmp` file behind; it is harmless and can be deleted by hand.
- **By hand.** No boot, task thread or marker builds the manual; nothing but the release calls the command. An operator may run it on a deployment as `codepad` from the project root: `bash @boilerplate/tooling/cli.sh build-manual` (one line per language, `... DONE`, or the failed languages and exit 1).
- **What leaves it alone.** A devstage release, a dynamic stage instance (`stage-instance.sh`), a quick deploy to any environment, a plain restart and a development run (`run.sh`) run no extraction and write no manual file. Nothing in a restart or a quick deploy writes or removes the stored manual either, so after a quick deploy to production the route serves the manual of the last full release (possibly stale against the new code: accepted).
- **What the servers do.** `/manual-<lang>.html` keeps its session guard (an anonymous request is redirected to login). It reads the stored file on each request: a readable regular file is served as HTML; missing, anything else at the path (a directory, a symlink loop, a file the server cannot read) or any stat or read failure, the answer is `404` with one plain line saying the manual is built by a full production release. The navigation link (`navigation.manual`) and the manual search hits (`search.manual`) appear only while a readable regular file exists for that language, by the same rule as the route (a stat and an access check, never an extraction).

## Files

| File | Purpose |
|------|---------|
| `threads.mjs` | Defines `doctag` thread |
| `module@doctag.mjs` | Registers `run@doctag/generateDocumentation` as boot step 9000 |
| `run@doctag/generateDocumentation.mjs` | Runs extraction and every generator, writes the output files |
| `module@servers.mjs` | Initializes assets for server threads and gives the hooks the stored manual's directory |
| `run/extractDocumentation.mjs` | Main extraction engine: `@DOC` tags, file tables, TOC |
| `run/generateNamespaceMap.mjs` | Generates `runtime/application-documentation/namespace-map.md` from loader directory conventions |
| `run/checkDocumentationDrift.mjs` | Flags `module.md` files committed long before their module's code |
| `run/checkDocCoverage.mjs` | Reports `.mjs` files missing a leading `@DOC` comment; its `uncoveredFiles` export is the rule `@boilerplate/tooling/check-doc-coverage.mjs` gates on |
| `run/syncSkills.mjs` | Skill linker: projects module `skills/` directories into `.claude/skills/` and `.agents/skills/` as generated copies |
| `include/skillSources.mjs` | Skill linker: collects and validates module skill sources (name, SKILL.md frontmatter, collisions) |
| `include/skillGitGuard.mjs` | Skill linker: the git guard — inside a work tree only ignored, untracked paths are written or removed |
| `include/skillTargetSync.mjs` | Skill linker: syncs one destination as marked copies and removes orphaned generated copies |
| `run@worker/extractManual.mjs` | Manual extraction from `@{LANG}` tags and `manual.{lang}.md`; worker only, every call counted |
| `store/manualExtractions.mjs` | Counts this thread's extractions since boot, read by the boot selftest |
| `run@worker/buildManual.mjs` | Builds every language into the stored manual; called only by `build-manual` |
| `hooks@worker/clicmd.build-manual.mjs` | CLI command `build-manual`, the full production release's step; exits 1 when a language failed |
| `include/manualStore.mjs` | The stored manual's path, readable-regular-file check and per-language writer (exclusive temporary file, then rename) |
| `run@servers/readDocumentation.mjs` | Reads generated documentation for serving |
| `run/readFrameworkChangelog.mjs` | Reads the framework changelog directory for `/changelog.txt`: `{ text }` (`""` when missing) or `{ error }`, never a throw, so the route's own log line is the only report |
| `include/changelogText.mjs` | Reads the changelog directory as one newest-first text: date folders descending; within a day pending entries (`<stamp>-….txt`), then versions descending, a `<version>/` folder's entries by stamp, a legacy `<version>.txt` verbatim |
| `hooks@servers/route.changelog.mjs` | Serves `/changelog.txt` from `@boilerplate/documentation/changelog/`, read lazily on the first logged-in request per thread |
| `include/lazyContent.mjs` | One memoised build per thread for the changelog route: shared by concurrent first requests, kept on success, dropped on failure |
| `selftest@worker/changelog-text.mjs` | The directory's order and separators |
| `selftest@worker/lazy-routes.mjs` | The changelog route reads nothing at registration or for an anonymous request, reads once, and retries after a failure |
| `selftest@worker/manual-release-only.mjs` | A normal boot made no extraction (the worker's count is 0) and wrote no manual file; the manual route, link and search never extract, serve or hide by the stored file, answer 404 without one, and treat a directory, a symlink loop or an unreadable file at the path as no manual |
| `selftest@worker/manual-build.mjs` | A failed language fails `build-manual` and keeps its stored file while the output says the languages are mixed; a failed rename removes only its own temporary file; a name collision leaves the foreign file intact; a reader polling during overlapping writes only sees complete files |
| `hooks@servers/route.documentation.mjs` | Serves `/documentation.html` and `.md` |
| `hooks@servers/route.manual.mjs` | Serves the stored `/manual-{lang}.html` per language, 404 while none is stored |
| `aid/documentation.mjs` | MCP/AI mega-tool — browse the module-doc index, read one doc by path, or read the framework changelog directory |

## Pitfalls

- **Generation never runs in module init.** `module.mjs` init is bounded by module-manager's 30 s `MODULE_LOAD_TIMEOUT`; the generators grow with the codebase and slow down on a loaded host. When generation ran in init, a loaded devpanel test drive crossed 30 s, doctag crashed, and readiness never came (2026-10-23). A boot step has no hard limit (a warning after 60 s).

## MCP Tools

| Tool | Category | Description |
|------|----------|-------------|
| `documentation_documentation` | system | One mega-tool with an `operation` param. `getDocumentation` (default) returns the compact module-doc INDEX (every module + a one-line description + its `module.md` Path); pass `path` to read ONE doc file (e.g. `@database-modules/database/module.md`); pass `full:true` to dump the entire ~1.6M-char concatenation (rarely needed). `getChangelog` returns the framework changelog, assembled newest first from `@boilerplate/documentation/changelog/`. |

### Documentation storage

`ß.RUNTIME.documentation` resolves to project-local `runtime/application-documentation`.
`ß.RUNTIME.frameworkDocumentation` resolves to `runtime/framework-documentation`,
a symlink created at startup to `../@boilerplate/documentation`. Framework-authored
manuals and the framework changelog (`changelog/<YYYY-MM-DD>/[<version>/]<stamp>-….txt`, the pre-2026-11-10 `<version>.txt` files are converted but still readable) live in `@boilerplate/documentation/`.
To adopt an existing `runtime/documentation`, stop the deployment and run
`bash @boilerplate/tooling/migrate-runtime.sh --apply`. The project-root
`documentation` alias is no longer required.

Skill cleanup requires an exact generated marker and a confirmed ENOENT at its recorded source directory. Invalid/unloaded sources preserve copies. Directory/file symlinks within either skill tree are refused before writes for that skill; other skills continue syncing.
