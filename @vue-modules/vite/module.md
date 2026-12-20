# vite - Build System

> **Execution environment:** The source container is for authoring and offline
> checks only. Framework/application startup, restarts, live CLI, selftests,
> database operations and browser verification belong on the selected devstage
> or production host, never in the source container or through a local mount.
> See `@boilerplate/documentation/deployment-environments.md` for host mapping
> and remote execution. Historical local-run examples do not override this rule.

Vite-powered build system for Vue applications.

## Overview

Manages the Vue application build process using Vite, including development server with HMR and production builds.

## Thread Targeting

Loads only in the `builder` thread via `module@builder.mjs`.

## Boot Sequence

| Step | Action |
|------|--------|
| 4000 | Verify the prepared frontend dependency tree against its lockfile (`npm_install` runs `@boilerplate/tooling/dependencies.mjs verify frontend`, as `starter.sh` runs it before boot; no npm run) |
| 4500 | Per buildname: collect components, run the `vite` hook chain, uplink symlinks, validate frontend dependencies |
| 8000 | Start dev server (dev mode — see Pitfalls) |
| 8100 | Vite build for each buildname and language |
| 8200 | Write `frontend.json` in the builder attempt log after every required build succeeds |

Every boot — development and production alike — collects the current inputs and runs step 8100 for every buildname and language. There is no boot-level skip: whether a previous output is reused is decided per build and language by `run@builder/build.mjs` (see Build Reuse). Dependency drift is an explicit report (`dependencies.sh report`), not a boot step.

## Build Reuse

`run@builder/build.mjs` fingerprints the collected source tree, build constants, language, frontend lock, builder implementation and Vite profile.
The profile records `mode`, `isProduction` and `sourcemap`. A development build can never satisfy a production request.
Paths are relative. A version bump, a different host or a different public port alone leaves the fingerprint unchanged.
Vite sets `ß_BOILERPLATE.BUILD_ID` to the fingerprint. Only the application socket client starts the build check.
Vite serve and HMR omit `BUILD_ID`. The index server advertises the installed fingerprint for each language.

The builder checks `runtime/index/<buildname>/<lang>` first. The fingerprint and named inputs must match.
`include/build-output.mjs` verifies the complete file set, including `index.html`, with sizes and SHA-256 checksums.
Production also checks the output digest in the release receipt when the receipt lists this fingerprint.
After a local miss, `include/release-build.mjs` can copy a matching release build into the temporary directory.
The receipt hash locates the upload. The per-language input fingerprint and digest of the output list authorize the copy.
The builder verifies the copied files before installation. It runs Vite locally on a miss.

A rebuild writes to a `.building` sibling, validates it, then swaps it in recoverably; the displaced output is kept under `runtime/reports/index-previous/`. A failing build leaves the last good output in place and fails the builder (fail closed): the dependent UI threads do not start on a half-built frontend.

## Build Process

1. Collect Vue components from all modules
2. Symlink module vue folders into `runtime/vue/<buildname>/` (uplink)
3. Generate vite configuration
4. Build for each `buildname` (admin, login, etc.) and language — output to `./runtime/index/<buildname>/<lang>`

The `sourceInfo` plugin only replaces exact placeholders of the form
`#!ß module #!`, `#!ß source #!`, and `#!ß file #!`. The detagger plugin
only runs on files that contain multilingual markers. Use `¤¤!` when a
literal `¤¤` delimiter must appear in examples or fixtures.

## Module Context

| Property | Type | Description |
|----------|------|-------------|
| `drift` | function | npm dependency drift (ingressed from the npm module) |
| `build` | function | Build hook |
| `detaggerPlugin` | function | Per-language `¤¤` string-stripping Vite plugin |
| `sourceInfo` | function | `#!ß … #!` placeholder-injection Vite plugin |
| `buildOutput` | object | `include/build-output.mjs`: `reuseDecision`, output manifest collection/verification, recoverable swap |
| `treeChecksums` | object | Per-buildname collected-tree checksums, computed once per boot |

## Configuration

Build names derived from thread roles:
```javascript
ß.thread(name).roles.servers.build // e.g., 'admin', 'login'
```

## Pitfalls

- The build target is `include/build-target.mjs` (es2022), never Vite's es2020 default: esbuild 0.25.9 lowering logical assignment miscompiles already-minified dependencies (xterm.js 6.0's requestMode threw `ReferenceError` on every DECRQM query, freezing the codepad terminal). Lowering it again fails `selftest@worker/build-target.mjs`.
- The dev server needs `ß.VITE_SERVE` in addition to `ß.DEV`; bootstep 8000 is otherwise a no-op. `ß.VITE_SERVE_BUILDNAME` selects the served buildname (default: the first buildname). It serves HTTPS on `ß.VITE_PORT` (entry `VITE_PORT` > env `VITE_PORT` > 9000) with HMR, under `strictPort` — a browser types this address, so it is a FIXED listener and two development instances on one host each declare their own.
- `frontendDependencies` fails the whole build with exit 108 when a Vue file has an unresolvable `@/<module>` import or `impose()` target.
- `frontendDependencies` never writes `ß`: it writes `available-modules.mjs` and returns the graph. Only builder bootstep 4500 publishes `ß.frontendDependencies`, because `@boilerplate/core/seal.mjs` makes every top-level `ß` binding read-only at boot end while `Object.isFrozen(ß)` stays false; a post-boot scan (vite-hmr rebuild) that assigned it threw "Cannot assign to read only property". `selftest@builder/frontend-dependencies-sealed.mjs` pins this.
- Existing output files never justify skipping a build. An earlier boot-level gate skipped the whole build pass whenever every `index.html` existed; deployments that preserve `runtime/` then served their first build after every later frontend change (on D250 devstage, a pre-0.4.128 login page kept sending `GET /logout`). `selftest@worker/build-reuse-decision.mjs` pins both the unconditional build pass and the reuse rules.
- Because every production boot now runs the build pass, a frontend dependency tree that is not prepared (`dependencies.sh install`) or a build error stops the builder instead of being silently skipped.

Step 8100 is registered separately for each build/language with a descriptive name. Builds remain sequential and required; the 60-second slow-step diagnostic applies to each independent build, not their cumulative duration. Regression: build-step-boundaries uses a pure registration double and never invokes Vite.
