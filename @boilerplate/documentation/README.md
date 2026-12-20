# @boilerplate/documentation — Structure and Conventions

This folder holds the framework-authored documentation. Files are tiered by how
they should be read; the tier determines whether a document is **normative**
(defines how the framework works and must work) or **historical**.

Each deployment exposes this directory through `runtime/framework-documentation`,
a symlink to `../@boilerplate/documentation`. Generated application documentation
is local to each deployment; framework documentation is shared with its framework.

## Tiers

| Tier | Where | Normative? | Rule |
|------|-------|-----------|------|
| Generated runtime | `runtime/application-documentation/` (`documentation.md`, `namespace-map.md`, `module-hierarchy.md`, `DOCUMENTATION.md`, `aid/`) | reference as of last generation; code wins | **Never hand-edit** — doctag regenerates them. `namespace-map.md` is the grep-first lookup for any `ß.*` name, module `fun/run/store/rpc` item, hook, channel, or component. |
| Authored, living | root-level `.md` files | yes | Keep in sync with code; code wins on conflict. |
| Change log | `changelog/<YYYY-MM-DD>/<version>/<stamp>-<random>[-<slug>].txt` | — | One folder per (UTC) day, one file per change. `bash @boilerplate/tooling/changelog-entry.sh --framework [--slug <words>]` prints a fresh, unversioned path (`<YYYY-MM-DD>/<stamp>-<random>[-<slug>].txt`), so concurrent changes never write the same file; `git_commit` (`@boilerplate/lib.sh`, via `checkpoint.sh`/`commit.sh`) moves the pending entries into `<version>/` under the version it commits. Before 2026-11-10 a day held one `<version>.txt` per version current then, entries newest first inside, each keyed by date and time; on 2026-11-10 they were split into `<version>/` folders, one file per entry, the reader's output unchanged. `@system-modules/documentation` reads the whole directory newest first (`/changelog.txt`, the `getChangelog` aid; `include/changelogText.mjs`: pending entries, then versions descending, a legacy `<version>.txt` still read), so the layout is load-bearing. The single `changelog.txt` and its monthly archives were converted into it on 2026-11-07 (older timestamp styles are kept as written). |
| Plans | `plans/` | proposals or superseded design history | Carries a `> STATUS:` header. Mark completed/superseded material explicitly; status takes precedence over its historical location. |
| Audits | `audits/` | findings, not philosophy | Campaign directories under audits; the current application campaign is fable-audit/ in the application checkout. |
| Workflow history | project-root `workspace/`, removed 2026-10-18 | no | Comments and module docs cite owner rulings and audit steps as `workspace/<workflow>/<step>`; read them with `git -C /srv/v4-devel show 88366f0f:workspace/<path>` (the last commit that holds them). |
| Archive | `archive/` | **no** | Completed migrations, implemented designs, superseded plans. Kept for history; never cite as current behavior. |

## Current authored root files

- `framework-philosophy.md` — the framework's core principles.
- `closed-namespace-module-system.md` — the closed-namespace architecture
  spec (referenced from `@boilerplate/core/module-manager.mjs` and the
  generated hierarchy doc — do not move without updating those).
- `fox-features.md` — living Fox feature list.
- `publish-fox.md` — runbook for publishing the FOX Flutter app.
- `modularity-17-split-plan.md` — living plan for splitting files over 250
  lines: the prioritised list every batch picks up from. It sits at the root,
  not in `plans/`, because the owner named this path; it carries a `> STATUS:`
  line like a plan.

## Conventions

- Every authored document in `plans/`, `audits/`, and `archive/` starts with
  a `> STATUS:` line (ACTIVE PLAN / COMPLETED AUDIT / ARCHIVED + one-line
  reason) directly under the title.
- Module- and collection-level documentation does NOT live here — it lives
  with the code (`<collection>/documentation.md`, `<module>/module.md`); see
  CLAUDE.md. This folder is for project-wide, cross-collection material only.
- The generated outputs live under the gitignored
  `runtime/application-documentation/` runtime tree; it does not belong in this authored
  documentation folder. These outputs and `changelog/` are read by code
  (`@system-modules/documentation`, `@system-modules/namespace-scan`), so their
  paths are load-bearing. Everything else can be reorganized freely as long
  as references are updated (grep before moving).
