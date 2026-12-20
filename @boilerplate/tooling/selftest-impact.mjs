// @DOC Traces changed source files through baseline and candidate reverse-dependency graphs to affected selftests with bounded paths and fallback reasons.
import { reaches } from "./format-sources.mjs";
import { codePointCompare } from "./release-receipt.mjs";
import { isCoreOrRunnerFile, isSelftestFile, moduleOfFile } from "./selftest-graph.mjs";
import { isDocOnly } from "./selftest-paths.mjs";

export const IMPACT_SCHEMA = "selftest-code-impact/v1";

const CONFIG_OR_DATA = /^(config\/|[^/]+\/[^/]+\/documents\/)/;

// Collects all registered tests from an inventory as flat records for fast lookup by source or module.
function indexInventory(inventory) {
    const bySource = new Map(); // logicalPath -> [entry]
    const byModule = new Map(); // moduleName -> [entry]
    const all = [];
    for (const [thread, tInfo] of Object.entries(inventory?.threads ?? {})) {
        for (const [key, t] of Object.entries(tInfo.tests ?? {})) {
            const rec = { thread, key, module: t.module, collection: t.collection, source: t.source, test: t };
            all.push(rec);
            if (!bySource.has(t.source)) bySource.set(t.source, []);
            bySource.get(t.source).push(rec);
            if (!byModule.has(t.module)) byModule.set(t.module, []);
            byModule.get(t.module).push(rec);
        }
    }
    return { bySource, byModule, all };
}

// Checks whether a changed file in a module is exclusively imported by selftest files (e.g. a test helper in include/ or harness/).
function isPureTestHelper(rel, graph) {
    if (!graph) return false;
    const segs = rel.split("/");
    if (segs.length < 4 || !/^(include|harness)$/.test(segs[2])) return false;
    const rev = graph.reverse.get(rel);
    if (!rev || rev.length === 0) return false;
    const seen = new Set([rel]);
    const queue = [...rev.map((e) => e.from)];
    let reachedTest = false;
    while (queue.length > 0) {
        const cur = queue.shift();
        if (seen.has(cur)) continue;
        seen.add(cur);
        if (isSelftestFile(cur)) {
            reachedTest = true;
            continue;
        }
        const curSegs = cur.split("/");
        if (curSegs.length < 4 || !/^(include|harness)$/.test(curSegs[2])) return false;
        const next = graph.reverse.get(cur) ?? [];
        if (next.length === 0) return false;
        for (const e of next) queue.push(e.from);
    }
    return reachedTest;
}

// Runs bounded BFS over the union of candidate and baseline reverse graphs from a single changed seed path.
export function traceFromSeed(seedPath, changeKind, graphs, maxDepth = 32) {
    const visited = new Map(); // file -> { path: [step...], reasonCode }
    const startStep = { node: seedPath, edge: changeKind };
    visited.set(seedPath, { path: [startStep], reasonCode: "direct-change" });
    const queue = [{ file: seedPath, depth: 0 }];
    const affectedModules = new Map(); // moduleName -> { path, threads: Set|null, reasonCode }

    const recordModule = (mod, pth, threads, reasonCode) => {
        const prev = affectedModules.get(mod);
        if (!prev) {
            affectedModules.set(mod, { path: pth, threads: threads ? new Set(threads) : null, reasonCode });
        } else if (prev.threads !== null) {
            if (threads === null) prev.threads = null;
            else for (const t of threads) prev.threads.add(t);
        }
    };

    const helperOnly = graphs.some((g) => isPureTestHelper(seedPath, g)) && !isSelftestFile(seedPath);

    while (queue.length > 0) {
        const { file, depth } = queue.shift();
        if (depth >= maxDepth) continue;
        const curInfo = visited.get(file);
        const mod = moduleOfFile(file);

        // A non-test, non-pure-test-helper file inside a module affects that module's own tests (constrained by its threads).
        if (mod && !isSelftestFile(file) && !(file === seedPath && helperOnly)) {
            let unionThreads = new Set();
            let unbounded = false;
            for (const g of graphs) {
                if (!g.inv.files.has(file)) continue;
                const ts = g.threadsForFile(file);
                if (ts === null) unbounded = true;
                else for (const t of ts) unionThreads.add(t);
            }
            if (unionThreads.size === 0 && !unbounded) unbounded = true;
            recordModule(mod.module, curInfo.path, unbounded ? null : unionThreads, depth === 0 ? "module-file-changed" : "transitive-dependency");
        }

        // Follow explicit reverse edges in both baseline and candidate graphs.
        for (const g of graphs) {
            for (const edge of g.reverse.get(file) ?? []) {
                if (visited.has(edge.from)) continue;
                const nextPath = [...curInfo.path, { node: edge.from, edge: edge.kind }];
                visited.set(edge.from, { path: nextPath, reasonCode: edge.kind.startsWith("hook:") ? "hook-dependency" : "transitive-dependency" });
                queue.push({ file: edge.from, depth: depth + 1 });
            }
            // Widen conservatively across open/dynamic edges whose scope can reach `file`:
            // - Specific dynamic dispatch (`hooks`, `wired:<kind>/<name>`, `dir:<name>`) always propagates.
            // - Generic framework loader utilities (@boilerplate/, @boilerplate-general/, @boilerplate-loaders/)
            //   dispatch on behalf of their callers; changing an application file does not flow backwards through them.
            // - Broad `module`/`global` reflection (e.g. `listModules()` + `getModuleContext(m)` inspecting metadata)
            //   only matches module entrypoints (`module.mjs`) or `ß.*` publishers, and is terminal (does not cascade
            //   through unrelated infrastructure hubs).
            for (const open of g.openEdges) {
                if (visited.has(open.file)) continue;
                if (open.file.startsWith("@boilerplate/") || open.file.startsWith("@boilerplate-general/") || open.file.startsWith("@boilerplate-loaders/")) continue;
                if (open.scope === "any" && open.reason.startsWith("dynamic import()")) {
                    const openMod = moduleOfFile(open.file);
                    if (openMod && mod && openMod.module !== mod.module) continue;
                }
                const isBroad = open.scope === "module" || open.scope === "global" || open.scope === "any";
                if (open.scope === "module" && !/^[^/]+\/[^/]+\/module(@[^.]+)?\.mjs$/.test(file)) continue;
                if (!reaches(open.scope, file, g.inv.index)) continue;
                const nextPath = [...curInfo.path, { node: open.file, edge: "open:" + open.scope + " (" + open.reason + ")" }];
                visited.set(open.file, { path: nextPath, reasonCode: "open-dynamic-dependency" });
                if (!isBroad) {
                    queue.push({ file: open.file, depth: depth + 1 });
                } else {
                    const openMod = moduleOfFile(open.file);
                    if (openMod && !isSelftestFile(open.file)) {
                        const ts = g.threadsForFile(open.file);
                        recordModule(openMod.module, nextPath, ts ? new Set(ts) : null, "open-dynamic-dependency");
                    }
                }
            }
        }
    }

    return { visited, affectedModules };
}

// Computes code-change impact: returns `{ schema, mode: "empty"|"bounded"|"full", fallbacks, selected, summary }`.
export function computeCodeImpact({ diff, inventory, candidateGraph, baselineGraph = null }) {
    const fallbacks = [];
    const selectedMap = new Map(); // thread\0key -> { thread, key, module, source, reasonCode, reason, path }
    const graphs = [candidateGraph, ...(baselineGraph ? [baselineGraph] : [])];

    if (diff.conservativeScope === "full") {
        for (const u of diff.uncertainties ?? []) fallbacks.push({ code: u.code, reason: u.reason, path: [] });
        if (fallbacks.length === 0) fallbacks.push({ code: "unbounded-diff", reason: "diff requested conservative full scope", path: [] });
    }
    if (!inventory?.complete) {
        fallbacks.push({
            code: "incomplete-inventory",
            reason: "test inventory is incomplete (" + (inventory?.incomplete?.length ?? 0) + " issue(s), " + (inventory?.duplicateKeys?.length ?? 0) + " duplicate key(s))",
            path: [],
        });
    }
    if (candidateGraph.failures.length > 0) {
        fallbacks.push({
            code: "graph-scan-failure",
            reason: "the code graph has " + candidateGraph.failures.length + " read failure(s); check-mjs-syntax.mjs names a file that does not parse",
            path: [],
        });
    }

    const idx = indexInventory(inventory);
    const addSelected = (rec, reasonCode, reason, depPath) => {
        const id = rec.thread + "\0" + rec.key;
        const prev = selectedMap.get(id);
        if (!prev || depPath.length < prev.path.length) {
            selectedMap.set(id, {
                thread: rec.thread,
                key: rec.key,
                module: rec.module,
                source: rec.source,
                reasonCode,
                reason,
                path: depPath,
            });
        }
    };

    for (const change of diff.changes ?? []) {
        const seedPaths = [...new Set([change.path, change.oldPath].filter(Boolean))];
        for (const seed of seedPaths) {
            if (isDocOnly(seed)) continue;
            if (CONFIG_OR_DATA.test(seed)) continue; // handled by resource/config impact (03)

            // 1. Escalate core framework, selftest runner, master thread definitions, and global loaders.
            const coreReason = isCoreOrRunnerFile(seed);
            if (coreReason) {
                fallbacks.push({
                    code: coreReason,
                    reason: seed + " (" + change.kind + ") affects " + coreReason + "; full selftest run required",
                    path: [{ node: seed, edge: change.kind }],
                });
                continue;
            }

            // 2. Root-level code file outside any collection (e.g. starter D250.mjs, package.json, deployment-scope.json).
            const mod = moduleOfFile(seed);
            if (!mod) {
                fallbacks.push({
                    code: "root-code-change",
                    reason: seed + " (" + change.kind + ") is outside module collections; scope cannot be bounded",
                    path: [{ node: seed, edge: change.kind }],
                });
                continue;
            }

            // 3. Traverse reverse dependency graph from this seed.
            const { visited, affectedModules } = traceFromSeed(seed, change.kind, graphs);

            // 3a. Directly reached selftest files (changed test, consumer of changed test helper, or test importing changed file).
            for (const [file, info] of visited) {
                if (!isSelftestFile(file)) continue;
                for (const rec of idx.bySource.get(file) ?? []) {
                    const reason =
                        file === seed
                            ? "selftest file " + seed + " was " + change.kind
                            : "selftest " + rec.key + " depends on " + seed + " via " + info.path.map((s) => s.edge).join(" -> ");
                    addSelected(rec, file === seed ? "changed-test" : info.reasonCode, reason, info.path);
                }
            }

            // 3b. Module-level tests for all directly or transitively affected modules, respecting thread constraints.
            for (const [modName, info] of affectedModules) {
                for (const rec of idx.byModule.get(modName) ?? []) {
                    if (info.threads !== null && !info.threads.has(rec.thread)) continue;
                    const reason =
                        modName === mod.module
                            ? "module " + modName + " changed (" + seed + ")"
                            : "module " + modName + " transitively depends on " + seed + " via " + info.path.map((s) => s.edge).join(" -> ");
                    addSelected(rec, info.reasonCode, reason, [...info.path, { node: rec.thread + ":" + rec.key, edge: "module-test" }]);
                }
            }

            // 3c. If a changed file is deleted/moved from a module that had tests, ensure old owner's tests are included if not already.
            if (change.kind === "deleted" || change.kind === "renamed") {
                for (const rec of idx.byModule.get(mod.module) ?? []) {
                    addSelected(rec, "removed-or-moved-file", "file " + seed + " was " + change.kind + " in module " + mod.module, [
                        { node: seed, edge: change.kind },
                        { node: rec.thread + ":" + rec.key, edge: "old-owner-module" },
                    ]);
                }
            }
        }
    }

    const selected = [...selectedMap.values()].sort((a, b) => codePointCompare(a.thread + "\0" + a.key, b.thread + "\0" + b.key));
    const mode = fallbacks.length > 0 ? "full" : selected.length === 0 ? "empty" : "bounded";

    return {
        schema: IMPACT_SCHEMA,
        analyzerVersion: candidateGraph.analyzerVersion,
        mode,
        fallbacks,
        selected,
        summary: {
            totalRegistered: idx.all.length,
            selectedCount: selected.length,
            fallbackCount: fallbacks.length,
        },
    };
}
