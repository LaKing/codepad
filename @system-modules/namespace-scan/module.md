# namespace-scan - Closed-Namespace Boot Gate and Dependency-Graph Tooling

Static AST scan of the whole backend source that builds the cross-module
dependency graph and enforces the two closed-namespace invariants at boot:
no bare cross-module `ß.<kind>.X` consumers, and no dependency cycles — the
tracked graph must stay an acyclic pyramid. Also generates
`documentation/module-hierarchy.md` and provides the codemods that migrated
the codebase to `this.ingress`. Design background:
`documentation/closed-namespace-module-system.md` and
`@boilerplate/documentation.md` ("Module Dependency Architecture").

## Contracts

- **`run/scan.mjs` is pure report** — walks every module dir across
  `ß.REPOSITORIES` (collections matching `-(general|loaders|modules)$`;
  `@boilerplate` core excluded — it *defines* the namespaces), acorn-parses
  each `.mjs`, and returns a report object. It never fails anything itself;
  enforcement lives in `module.mjs` here (see the local-snapshot note below). Collection/module/file symlinks
  are followed using their target type, with realpath de-duplication during
  recursive walks so deployment uplinks work without permitting link cycles.
- **Scan integrity is fail-closed.** The report carries
  `integrity: { ok, status, reasons }` plus `discoveredFiles`/`parsedFiles`.
  An empty module map or zero parsed files is `DEGRADED`, logged red by a
  non-quiet scan, and the boot gate exits 109; an empty scan can never
  be labelled `ENFORCED`. A thrown scan is fatal for the same reason.
- **Edge classes.** Three kinds fold into ONE enforced graph:
  declared `this.ingress(ß.module.X)` edges; bare cross-module
  `ß.run/fun/store/rpc.X` member accesses; and literal-target
  `ß.ModuleManager.getModuleContext/getModuleExports/resolveRunner(...)`
  calls — a literal module argument is a real static dependency and gets NO
  free pass. Non-literal / `listSurface` ModuleManager calls are genuine
  data-driven dispatch: counted (`kernelDynamicCalls`) but exempt. `ß.aid`
  is not scanned — aid dispatch is data-driven by design.
- **FATAL boot gate** (here: `module.mjs`, bootstep 120, `codepad` thread;
  upstream: `module@admin.mjs`, admin thread):
  degraded scan integrity, `bareConsumers > 0` (namespace breach), or
  `cycles.length > 0` (pyramid
  breach) → `process.exit(109)` — distinct from the missing-dependency 108
  so a regression is unmissable. Cycles are Tarjan SCCs of size ≥ 2 —
  accurate membership, not a DFS-revisit heuristic.
- **Service factories are report-only.** Module-owned `ß.<name>` globals
  (each a `ß.<name>.mjs` primitive — `ß.database`, `ß.id`, `ß.translate`, …)
  are folded into a FULL graph for honest ranks and *latent*-cycle detection
  (`latentCycleGroups` — the Phase-4 fuses that become real cycles once the
  factories close), but stay OUT of the fatal gate. Kernel/stdlib owners
  (loggers, type guards, fs, dates, …) are excluded as universal substrate
  (`KERNEL_FACTORY_OWNERS`).
- **Rank** = longest outgoing dependency chain over the full graph
  (foundational = 0, application leaves = high). The visiting guard makes it
  terminate on cycles (back-edge contributes 0), so ranks are a usable draft
  even on a cyclic graph — but rank is NOT a cycle detector; SCCs are.
- **`run/generateHierarchy.mjs`** writes `documentation/module-hierarchy.md`
  (Mermaid collection graph + rank pyramid + factory hubs + latent cycles).
  Called by the doctag thread; do not edit the output by hand.
- **Codemods** (`run/migrate.mjs`, `run/promote.mjs`): dry-run unless
  `{ apply: true }`. `migrate` rewrites bare cross-module `ß.run/fun/store.X`
  to `this.ingress(ß.module.X)` where `this` provably carries the module
  context (non-arrow depth 1 inside the exported entry), else to
  `ß.ModuleManager.getModuleContext("X")`, preserving `?.` softness.
  `promote` upgrades context-bearing `getModuleContext` sites to ingress —
  its context test is an **allowlist** (module/loader-dir/channel files
  only): be certain before promoting, because primitive `ß.*.mjs` bodies and
  db collection/document core have a different `this`. Both skip the
  module-manager, the loaders, and this module itself.

## Pitfalls

- **Bare SELF-references are a blind spot.** The scan (and migrate) skip
  `target === owner` sites, so a bare `ß.run.<self>.x` inside its own module
  is never flagged — yet the namespaces have no global mirror, so at runtime
  it fails SOFT as `undefined` (no throw, just a silently missing function).
  Always reach your own surface via `this.run.x` / `this.fun.x`. Several
  such sites bit in 2026-06 (fox SessionItems among them). Same blindness
  applies to targets that match no known module directory.
- Computed accesses (`ß.run[expr]`) are counted as `dynamicSites` but not
  gated — dynamic dispatch is invisible to the invariant.
- The factory map only covers simple-identifier `ß.<name>.mjs` primitives;
  globals assigned inside `module.mjs` (e.g. `ß.pattern`) are not tracked.
- `getModuleContext` (and `ingress`) both count as dependency edges — you
  cannot dodge a module cycle by swapping one for the other; host the
  consumer in the owning module instead.
- The module map is filesystem-derived, thread-independent — it covers
  modules NOT loaded on the scanning thread, so the gate sees the whole
  repo, not just the gating thread's module set.
- The gate module reaches its own `run.scan` via
  `ß.ModuleManager.getModuleContext("namespace-scan")` — the bootstep
  callback's `this` is not the module context, and the closed namespaces
  leave no other path.
- Parse and read errors are counted (`parseErrors`/`readErrors`, with the
  offending paths in `parseFailures`/`readFailures`) and the file is skipped —
  but skipping is NOT silent: any unexpected omission degrades `integrity`, so
  a file the scan could not parse fails the gate (exit 109) rather than passing
  unexamined. A broken file cannot hide an edge behind a green scan.
- **`rankDraft` is a census — but only since the 2026-07-25 fix.** `computeRanks`
  used to walk the edge map alone, so a module that was neither the source nor
  the target of an ingress/kernel/service-factory edge never entered the report
  and vanished from `documentation/module-hierarchy.md` (26 of 63 modules and 5
  of 7 collections on codepad4 — whole collections absent, silently). It is now
  seeded with the full module list; an edgeless module is rank 0, having no
  outgoing chain. Enforcement never depended on this (an edgeless module cannot
  be in a cycle or be a bare consumer). The generated pyramid then splits that
  bottom tier by in-degree — **rank 0 — dependency-free providers** (8 here)
  versus **unconnected — no tracked edges** (37 here) — so a disconnected
  module is never presented as bedrock. Both changes were made upstream and
  re-copied, keeping `run/` verbatim.

## Local snapshot (codepad4)

This module is a **copy** of `/srv/v4-devel/@system-modules/namespace-scan`, not a symlink like
the rest of the framework, because codepad4 needs one file to differ. Synced from upstream
`29c40b3b` (v4-devel 0.4.75, 2026-07-25).

- **`module.mjs` is the local delta.** codepad4 has no `admin` thread (threads: `codepad`, `mcp`,
  `builder`, plus the `doctag` task), so upstream's `module@admin.mjs` gate would never load. The
  same gate is reimplemented in `module.mjs`, guarded by `if (ß.THREAD !== "codepad") return;`.
  `module@admin.mjs` is deliberately NOT copied.
- **Everything under `run/` is verbatim upstream** — re-sync by copying it wholesale.
- **Re-check the gate when you re-sync.** Its pass/fail conditions travel with the scanner's
  report shape: the scan-integrity term (`!r.integrity.ok`), the fail-closed `catch`, and the
  report-only latent-cycle notice all arrived in upstream's `module@admin.mjs` after the first
  snapshot. Diff `module.mjs` against upstream's `module@admin.mjs`, not just the `run/` files.

### Pitfalls

- A partial sync is silent. The June 2026 snapshot took only `run/scan.mjs`, so when the linked
  (newer) `@system-modules/documentation` began calling
  `this.ingress(ß.module["namespace-scan"]).run.generateHierarchy()`, the call resolved to
  `undefined` and threw. doctag catches it, so the only symptom was a missing
  `documentation/module-hierarchy.md` — not a failure anyone would notice. Sync the module as a
  whole, and treat "ingress returned a context but the run is undefined" as a version-skew
  signature rather than an ingress problem.
