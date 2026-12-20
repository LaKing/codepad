# Dependency releases: locks as records of validated updates

> **Execution environment:** The source container is for authoring and offline
> checks only. Framework/application startup, restarts, live CLI, selftests,
> database operations and browser verification belong on the selected devstage
> or production host, never in the source container or through a local mount.
> See `@boilerplate/documentation/deployment-environments.md` for host mapping
> and remote execution. Historical local-run examples do not override this rule.

STATUS: stage one implemented 2026-09-09 (capture, locks, no resolution at boot).
Stages two and three are planned below.

## Principles

- **Module isolation.** Every backend module owns its `npm.sh` (the human
  declaration), `package.json`, `package-lock.json` and `node_modules`. No
  shared pool, no hoisting. Frontend packages live in a separate build
  environment (`runtime/vue`) prepared from ONE composed manifest per project.
- **Lockfiles record validated updates.** Manifests and locks are committed
  source. They change only through `dependencies.sh update`, followed by
  validation and a commit; nobody edits them by hand and boot never resolves.
- **Declarations keep their meaning.** A bare name in `npm.sh`/`vue.sh` may
  move to the latest release on update; an explicit version, range or tag is
  passed verbatim. Flags on the declaration line (`--force`, …) travel with it.
- **One Node major per project** in `@boilerplate/node-version`. The installer
  installs that major (`nvm install --no-use <major>`), resolves its executable
  explicitly (`nvm which <major>`, never the account default) and writes it into
  the service unit; `starter.sh` refuses another major. Every manifest carries
  `engines.node` for the pinned major and installation uses `--engine-strict`.
- **Boot verifies, never installs.** `dependencies.mjs verify` (run by
  `starter.sh` before forking and again by the vite builder for the frontend)
  proves each tree: declarations ↔ manifest ↔ lock agree, every applicable
  locked entry (transitive included) is installed at its locked version, and
  the stamp (`node_modules/.boilerplate-install.json`) matches the current lock
  and the running Node major. Anything else fails the boot with the command to
  run. No registry access happens at startup: the drift watch is
  `dependencies.sh report`, an explicit command.
- **Full releases reuse verified installations.** `deploy-release.sh` runs
  `install --reuse --quiet` before it replaces the active receipt. For each
  module and the frontend, the receipt must match the manifest, lock and
  script review. The stamp must identify a clean install at the same path
  with the same Node and npm versions. New stamps also bind the manifest and
  review to the actual install, even if a deployment stops before activation.
  The installer holds the dependency lease, checks the inventory and exercises
  the reviewed native packages. A failed check or a local `.npmrc` triggers
  a clean install of that target. Invalid declarations or reviews still fail
  the release. The final `verify` covers all targets. Inventory checks package
  versions, not every file in a package. Use plain `install` to repair files.
- **Package install scripts run only by review.** Clean installs and `validate`
  run `npm ci --ignore-scripts`, so npm itself runs no package lifecycle
  script. Each module that locks a package with one keeps
  `install-scripts.json` beside its lock: every such lock entry, as
  `"<name>@<version>": { "run": true|false, "reason": "…" }`. Only `run: true`
  entries are rebuilt afterwards (`npm rebuild <name>@<version>`), and each
  names a `use` statement that exercises the native part its script provides
  or selects (esbuild transforms through its platform binary, sharp renders a
  PNG, bcrypt hashes, zeromq opens a socket); it runs against the loaded
  package in the installed tree and the stamp is written only if all pass.
  Importing alone is not enough: esbuild imports without its binary. A use
  check proves the installed native part works, not that the script ran —
  zeromq, for example, loads its shipped prebuild without it. An unreviewed entry, or a review for a
  version the lock no longer has, fails `install`, `validate` and
  `consistency`, so a lock update that brings a new or changed script needs a
  reviewed line first: read the package's script at that version, record
  whether the project needs its effect and why. No blanket allowance exists.
  Current reviews run zeromq, sharp, bcrypt and esbuild (prebuilt binaries
  from the lock, selected or checked by the script) and skip protobufjs (a
  version-scheme warning), @firebase/util (acts only with
  `FIREBASE_WEBAPP_CONFIG`, which is never set), fastify-socket.io
  (`npx only-allow pnpm` guard) and fsevents (macOS only).
- **Running trees are protected by a dependency lease, not by discovery.**
  Every launcher (`starter.sh`) holds `runtime/processes/dependencies.lock`
  of its own project AND of its framework checkout **shared** for as long as
  it runs (the forked threads inherit the descriptors). `install` and `update`
  take the owner's file **exclusively** for the whole replacement, so a
  running instance — the checkout's own or any application linking it,
  wherever it lives — blocks the replacement, and no instance can start while
  one is in progress. The owner's `application.lock` is checked too, for
  launchers started before shared leases existed. Writes from an application
  into framework-owned trees are refused: framework trees are prepared from
  the framework checkout. Until stage two's release directories exist,
  deployment stops the affected application before preparing.
- **Explicit specifications agree with the manifest as written.** A bare
  declaration accepts whatever version was captured; `foo@2`, `foo@^2.1`,
  `foo@1.2.3` or `foo@next` must appear in `package.json` exactly so
  (`update` restores the declared string after npm's caret normalisation and
  re-syncs the lock root; exact versions are installed with `--save-exact`).
  Changing an explicit declaration therefore makes the tree inconsistent until
  `update` runs.
- **Import smoke on validation.** Each backend package must import under the
  pinned Node once it resolves; a package that declares a root entry
  (`main`, `module` or `exports["."]`) whose file is missing is a broken
  package and fails, unless the module's `npm.sh` carries a reviewed
  `# import-smoke: subpath-only <name>` line; packages without any root entry
  (asset-only) and subpath-only exports are present, not failures.
- **Frontend composition belongs to the application's module set, not to
  file layout.** Collections are discovered by the boot's own contract
  (`check-module-names.mjs` inventory: top-level `*-general`/`*-loaders`/
  `*-modules` directories), so generated trees such as `runtime/vue` — which
  carries a composed `vue.sh` — are never modules. An existing
  `<project>/frontend/package.json` selects the application-owned manifest
  and lock; a missing lock or an invalid manifest fails by name, never falls
  back. Without it the framework's own `@vue-modules/vite/frontend/` is used,
  and that reuse is valid only while it matches THIS project's `vue.sh`
  declarations exactly — an application linking a subset of the framework's
  collections (or adding its own frontend modules) fails consistency with the
  initialization hint. A symlinked source project and its copied deployment
  therefore select the same manifest with the same verdict. Application
  packages never enter the framework lock.
- **Initializing application ownership is explicit.**
  `dependencies.sh capture frontend --application` selects
  `<project>/frontend/` before it exists and records the manifest from the
  declarations and the lock from the prepared `runtime/vue` tree (or a fresh
  scratch resolution — check the reported provenance and run `validate
  frontend` before deploying). It is refused where `@boilerplate` physically
  lives in the project (the framework checkout, or a flattened deployment):
  initialize in the application's source project, commit
  `frontend/package.json` + `frontend/package-lock.json`; the release carries
  them on its own, without a `deployment-scope.json` entry
  ([deployment-environments.md](deployment-environments.md)).

## Tool

`bash @boilerplate/tooling/dependencies.sh <verb> [module-fragment|frontend ...]`
runs with the pinned Node (NODE_BIN, else `nvm which <major>`):

| Verb | Effect |
|---|---|
| `list` | roots and whether each is locked |
| `capture` | (`capture frontend --application` initializes application frontend ownership, see above) record today's installed tree: manifest from the declarations (exact versions for bare ones, undeclared entries dropped and reported), lock derived beside the tree — or, for a relocated frontend tree whose hidden lockfile is unusable, resolved in a scratch directory and stamped as a new combination; the tree is stamped only when it matches the lock exactly. Stage-one migration only |
| `install` | `npm ci --engine-strict --omit=dev` from each lock (frontend: into `runtime/vue`) under the lease, inventory checked, then stamp |
| `install --reuse` | Check each target against the active release and install only targets that need replacement. Report the reused and installed counts. |
| `verify` | the boot check, offline (consistency, full inventory, stamps) |
| `consistency` | offline, no installed tree needed: declarations (`npm.sh`/`vue.sh`) ↔ `package.json` ↔ `package-lock.json` agree for every root. What `install` refuses on, so gate a publish or a candidate on it: a tree that fails it cannot be installed |
| `update` | the ONLY re-resolution per declaration rules, under the lease; rewrites manifest and lock, installs, stamps, prints changes. Commit once validated |
| `validate` | isolated reconstruction of a lock (scratch `npm ci`), full-inventory parity with the prepared tree, import smoke for backend packages, provenance (tested tree vs fresh combination). Acceptance evidence |
| `report` | explicit registry read: newer releases per root (`npm outdated`). Never at boot |

## Stage two (planned): release candidates and promotion

Devstage deployment assembles a candidate from the latest validated framework
revision and the application's modules, prepares dependencies in a separate
release directory (or a matching build environment), builds and tests before
activation. Production promotes that exact candidate: same revisions, same
locks, compatible build artifacts; no resolution during deployment or
startup. Installed trees are platform artifacts: distributed with the modules
when Node, architecture and system compatibility match, otherwise
reconstructed from the lock during release preparation. The previous release
is preserved for rollback. Exact Node and npm versions are selected per
release and recorded in its manifest.

## Stage three (planned): daily framework updates

An isolated checkout runs `dependencies.sh update` for every module and the
frontend, installs, runs validation, and commits on success; a failed candidate
leaves the validated framework unchanged and produces an actionable report.
