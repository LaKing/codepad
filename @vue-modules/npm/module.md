# npm - Package Management

NPM dependency installation and version-drift watch for the Vue build process.

## Overview

Frontend packages declared in each module's `vue.sh` are resolved ONLY by the
explicit update verb of `@boilerplate/tooling/dependencies.sh` (`update frontend`),
which rewrites the project's frontend manifest and lockfile (application-owned
`frontend/` when `<project>/frontend/package.json` exists — initialized with
`capture frontend --application` — otherwise the framework's
`@vue-modules/vite/frontend`, valid only while it matches the project's
declarations). Preparation (`npm ci` into
`runtime/vue`) happens at installation or release preparation; boot only
verifies the prepared tree against the lock. `run/drift.mjs` is the
**dependency drift watch** that makes every recorded version change visible.
See `@boilerplate/documentation/dependency-releases.md`.

## Contracts

- **Declarations keep their meaning; the lock is the record.** On `update`, a
  bare `vue.sh` declaration resolves to the latest published version and an
  explicit `@version`/`@range`/`@tag` is passed verbatim, so pinning stays a
  property of the declaration. The result is committed as the manifest and
  lockfile; nothing at boot resolves, installs or contacts the registry. The
  builder's bootstep 4000 (`run@builder/npm_install.mjs`, through the
  `dependencies.mjs verify frontend` command line) verifies that
  `runtime/vue/node_modules` carries the stamp of the current lock and Node
  major and fails the boot clearly otherwise.
- **Per-module dependency changelog.** Each module that declares Vue packages gets a
  tracked, generated `dependency-changelog.md` in its root (marker:
  `<!-- @generated dependency-drift`), newest entry first. The latest record per package
  is the baseline the next run compares against — the file is both the report and the
  state, so it survives `var/` wipes and travels in git.
- **Two drift directions.** *Upgraded*: the installed version differs from the last
  record (a clean rebuild pulled something new — exactly how Vuetify 4.0.7 → 4.1.1
  broke the labs import on 2026-06-11). *Available*: the npm registry has a newer
  release than what is installed — reported once per release, so the surprise is
  consumed before the rebuild that installs it.
- **Publisher notes on drift.** On either drift the publisher's GitHub release notes for
  the version span are fetched (repository resolved from the installed package.json, tag
  versions matched semver-wise) and appended to the entry, truncated per release, with a
  compare URL fallback.
- **Best-effort networking, never red.** All registry/GitHub fetches go through a quiet
  local GET helper that resolves `null` on any failure — failures degrade to yellow
  `ntc`/notes-unavailable lines. The drift watch must never fail a build or redden the
  `verify.sh` log scan. (This is also why it does not use `ß.fetchJson`, which reports
  failures via `ß.err`.)
- Orchestration: no longer part of boot. `run@builder/dependencyDrift.mjs` stays
  as the recorder for stage three's scheduled update job; the explicit registry
  read today is `bash @boilerplate/tooling/dependencies.sh report`.

## API

| Function | Description |
|----------|-------------|
| `ß.run.npm.clean({ directory })` | Remove package.json / package-lock.json / node_modules from a build root |
| `ß.run.npm.drift({ module, packages, directory, moduleDir })` | Record versions + report drift for one module (see Contracts) |
| `ß.fun.npm.packageName(declaration)` | Bare package name from an install declaration |
| `ß.fun.npm.semverCompare(a, b)` | -1/0/1 semver-ish comparison (prerelease below release) |
| `ß.fun.npm.parseDependencyChangelog(text)` | `{ installed, available }` maps from a dependency-changelog.md |
