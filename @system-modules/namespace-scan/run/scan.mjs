// @DOC Static scan of backend source: follows symlinked deploy trees, reports cross-module dependencies, and marks an empty/incomplete scan DEGRADED for the boot gate.
/* global ß */
import fs from "node:fs";
import path from "node:path";

// run/fun/store/rpc are static-address per-module surfaces. aid is data-driven (enumerated
// by module+name from a payload), so a bare ß.aid.X is not a static cross-module edge.
const KINDS = new Set(["run", "fun", "store", "rpc"]);
// Service factories = module-owned ß.<name> globals (each defined by a ß.<name>.mjs primitive) that
// represent a real dependency on the owning module — e.g. ß.database, ß.id, ß.getVmContext, ß.translate.
// They are NOT in KINDS, so the scanner was blind to them: the heaviest edges in the system
// (everything -> database/id/translate/...) were absent, hiding architectural inversions and making
// derived ranks unreliable (a provider can look like a sink when its only back-edge runs through a
// service factory — see the fox-resources@0 canary). We fold them into a FULL graph for honest ranks +
// latent-cycle detection, but strictly REPORT-ONLY: the FATAL `cycles` stays over the enforced
// (ingress+kernel) graph, because closing the factories is a separate phase and gating them now would
// exit-109 on edges nobody has migrated yet. Kernel/stdlib globals (loggers, type guards, process
// constants, helpers, dates, fs, parser, loaders) are the universal substrate, excluded by owner below.
const KERNEL_FACTORY_OWNERS = new Set([
    "environmental-constants", "debug-logging", "ambient-context", "type-determination",
    "helper-functions", "object-functions", "eval-functions", "date-and-time", "fs",
    "module-functions", "acorn", "branding",
    "run", "fun", "store", "rpc", "hooks", "config", "selftest", "aid",
]);
const IGNORE_DIRS = new Set(["node_modules", ".git", "var", "dist", ".cache", "uploads", "database-export", "fox-builds", "index"]);
const COLLECTION_RE = /-(general|loaders|modules)$/; // loadable module collections (@boilerplate core excluded — it defines the namespaces)

function entryKind(entry, full) {
    if (entry.isDirectory()) return "directory";
    if (entry.isFile()) return "file";
    if (!entry.isSymbolicLink()) return null;
    try {
        const target = fs.statSync(full);
        if (target.isDirectory()) return "directory";
        if (target.isFile()) return "file";
    } catch {
        return null;
    }
    return null;
}

function walkFiles(dir, out, visited = new Set()) {
    let real;
    try { real = fs.realpathSync(dir); } catch { return; }
    if (visited.has(real)) return;
    visited.add(real);

    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
        if (e.name.startsWith(".") || IGNORE_DIRS.has(e.name)) continue;
        const full = path.join(dir, e.name);
        const kind = entryKind(e, full);
        if (kind === "directory") walkFiles(full, out, visited);
        else if (kind === "file" && full.endsWith(".mjs")) out.push(full);
    }
}

// Complete module -> { collection, dir } map from the filesystem (thread-independent — covers
// modules not loaded on the scanning thread, unlike ß.modules()).
function buildModuleMap(repositories) {
    const map = new Map();
    for (const repo of repositories) {
        let cols;
        try { cols = fs.readdirSync(repo, { withFileTypes: true }); } catch { continue; }
        for (const c of cols) {
            const cdir = path.join(repo, c.name);
            if (entryKind(c, cdir) !== "directory" || !COLLECTION_RE.test(c.name)) continue;
            let mods;
            try { mods = fs.readdirSync(cdir, { withFileTypes: true }); } catch { continue; }
            for (const m of mods) {
                const mdir = path.join(cdir, m.name);
                if (entryKind(m, mdir) === "directory") map.set(m.name, { collection: c.name, dir: mdir });
            }
        }
    }
    return map;
}

// name -> owning module, for every module-owned ß.<name>.mjs primitive whose owner is not kernel/stdlib.
// Only simple-identifier names (ß.database, not ß.fs.getFileChecksum) — those are the ones a ß.<name>
// member expression can match. Globals defined in module.mjs (e.g. ß.pattern) are not covered yet.
function buildFactoryMap(moduleMap) {
    const map = new Map();
    for (const [owner, info] of moduleMap) {
        if (KERNEL_FACTORY_OWNERS.has(owner)) continue;
        let entries;
        try { entries = fs.readdirSync(info.dir, { withFileTypes: true }); } catch { continue; }
        for (const e of entries) {
            if (entryKind(e, path.join(info.dir, e.name)) !== "file") continue;
            const m = /^ß\.([A-Za-z_$][\w$]*)\.mjs$/.exec(e.name);
            if (m) map.set(m[1], owner);
        }
    }
    return map;
}

function walkAst(node, visit) {
    if (!node || typeof node !== "object") return;
    if (typeof node.type === "string") visit(node);
    for (const key in node) {
        if (key === "loc" || key === "start" || key === "end") continue;
        const child = node[key];
        if (Array.isArray(child)) for (const c of child) walkAst(c, visit);
        else if (child && typeof child === "object" && typeof child.type === "string") walkAst(child, visit);
    }
}

// Heuristic: does this file's `this` carry the module context (so this.ingress is reachable)?
function contextBearing(file) {
    if (/\/ß\.[^/]+\.mjs$/.test(file)) return false; // core-loaded primitive body (this != module context)
    if (/\/(collection|document)\//.test(file)) return false; // db core functions (this = Document/Collection)
    return true;
}

// Resolve the target module of a this.ingress(...) argument: "X", ß.module.X, or ß.module["X"].
function ingressTarget(arg) {
    if (!arg) return null;
    if (arg.type === "Literal" && typeof arg.value === "string") return arg.value;
    if (arg.type === "MemberExpression" && arg.object?.type === "MemberExpression"
        && arg.object.object?.name === "ß" && arg.object.property?.name === "module") {
        if (!arg.computed && arg.property?.type === "Identifier") return arg.property.name;
        if (arg.computed && arg.property?.type === "Literal" && typeof arg.property.value === "string") return arg.property.value;
    }
    return null;
}

// Detect a ß.ModuleManager.<method>(...) call — the privileged NON-ingress access path — and the
// module it references. getModuleContext/getModuleExports name the module in arg0; resolveRunner in
// arg1; listSurface enumerates (no single target). A LITERAL module arg is a real, static cross-module
// dependency and MUST be folded into the graph + cycle/pyramid check exactly like ingress — it is NOT a
// free pass. A non-literal arg is genuine data-driven dispatch (the audited kernel exemption).
// registerExports/setModuleContext are writes, not reads — ignored.
function mmCall(node) {
    if (node.type !== "CallExpression") return null;
    const c = node.callee;
    if (c?.type !== "MemberExpression" || c.computed) return null;
    if (c.object?.type !== "MemberExpression" || c.object.object?.name !== "ß" || c.object.property?.name !== "ModuleManager") return null;
    const method = c.property?.name;
    if (method === "listSurface") return { dynamic: true };
    let argIdx;
    if (method === "getModuleContext" || method === "getModuleExports") argIdx = 0;
    else if (method === "resolveRunner") argIdx = 1;
    else return null;
    const arg = node.arguments?.[argIdx];
    if (arg?.type === "Literal" && typeof arg.value === "string") return { target: arg.value };
    return { dynamic: true };
}

function extractFromAst(ast, factoryNames) {
    const ingress = [];
    const consumers = [];
    const kernel = [];
    const factories = [];
    walkAst(ast, (node) => {
        // ß.<name> where <name> is a tracked module-owned service factory — a real cross-module edge.
        if (node.type === "MemberExpression" && !node.computed
            && node.object?.type === "Identifier" && node.object.name === "ß"
            && node.property?.type === "Identifier" && factoryNames.has(node.property.name)) {
            factories.push({ factory: node.property.name, line: node.loc?.start.line });
        }
        if (node.type === "CallExpression" && node.callee?.type === "MemberExpression"
            && node.callee.object?.type === "ThisExpression" && node.callee.property?.name === "ingress" && !node.callee.computed) {
            const t = ingressTarget(node.arguments?.[0]);
            if (t) ingress.push(t);
        }
        if (node.type === "MemberExpression" && node.object?.type === "MemberExpression"
            && node.object.object?.type === "Identifier" && node.object.object.name === "ß"
            && node.object.property?.type === "Identifier" && KINDS.has(node.object.property.name) && !node.object.computed) {
            const kind = node.object.property.name;
            const line = node.loc?.start.line;
            if (!node.computed && node.property?.type === "Identifier") consumers.push({ kind, target: node.property.name, line });
            else if (node.computed && node.property?.type === "Literal" && typeof node.property.value === "string") consumers.push({ kind, target: node.property.value, line });
            else if (node.computed) consumers.push({ kind, target: null, line, dynamic: true });
        }
        const mm = mmCall(node);
        if (mm) kernel.push({ target: mm.target ?? null, dynamic: !!mm.dynamic, line: node.loc?.start.line });
    });
    return { ingress, consumers, kernel, factories };
}

function addEdge(edges, a, b) {
    if (!edges.has(a)) edges.set(a, new Set());
    edges.get(a).add(b);
}

// rank = longest outgoing dependency chain (foundational = 0, app leaves = high). The visiting guard
// makes it terminate on cycles (a back-edge contributes 0), so ranks are a usable draft even when the
// graph is cyclic — but it is NOT a cycle detector; use stronglyConnected for that.
//
// `nodes` is the FULL module list. Walking only the edge map ranks a module solely if it is one end
// of an edge — so every module with no tracked dependency in either direction was missing from the
// report entirely, and therefore from documentation/module-hierarchy.md: its pyramid AND its
// collection list (26 of 63 modules and 5 of 7 collections on codepad4, whole collections gone).
// Enforcement never depended on this (an edgeless module cannot be in a cycle), but the hierarchy
// claimed to be a census and was not. An edgeless module has no outgoing chain, so it is rank 0 by
// this function's own definition.
function computeRanks(edges, nodes = []) {
    const memo = new Map();
    const visiting = new Set();
    function r(n) {
        if (memo.has(n)) return memo.get(n);
        if (visiting.has(n)) return 0;
        visiting.add(n);
        let max = 0;
        for (const dep of edges.get(n) || []) if (dep !== n) max = Math.max(max, 1 + r(dep));
        visiting.delete(n);
        memo.set(n, max);
        return max;
    }
    for (const n of edges.keys()) r(n);
    for (const n of nodes) r(n); // edgeless modules — no-op for anything already ranked above
    return { rank: memo };
}

// Tarjan's strongly-connected components — the CORRECT cycle detector. A cycle is exactly an SCC of
// size >= 2 (self-loops are never added: every addEdge call upstream is guarded by a !== owner check).
// Recursive; depth is bounded by the longest acyclic chain (pyramid depth ~ tens), not node count.
function stronglyConnected(edges) {
    const index = new Map(), low = new Map(), onStack = new Set(), stack = [];
    let idx = 0;
    const sccs = [];
    const nodes = new Set();
    for (const [a, set] of edges) { nodes.add(a); for (const b of set) nodes.add(b); }
    function sc(v) {
        index.set(v, idx); low.set(v, idx); idx++;
        stack.push(v); onStack.add(v);
        for (const w of edges.get(v) || []) {
            if (!index.has(w)) { sc(w); low.set(v, Math.min(low.get(v), low.get(w))); }
            else if (onStack.has(w)) { low.set(v, Math.min(low.get(v), index.get(w))); }
        }
        if (low.get(v) === index.get(v)) {
            const comp = [];
            let w;
            do { w = stack.pop(); onStack.delete(w); comp.push(w); } while (w !== v);
            sccs.push(comp);
        }
    }
    for (const v of nodes) if (!index.has(v)) sc(v);
    return sccs;
}

// Cycle groups (SCCs of size >= 2) in a graph, each sorted for stable output.
function cycleGroupsOf(edges) {
    return stronglyConnected(edges).filter((c) => c.length >= 2).map((c) => c.sort());
}

export default async function scan({ verbose = false, quiet = false, repositories: repositoryOverride } = {}) {
    const acornParse = ß.acorn.parse(); // ß.acorn.parse is `() => parse` — call it to get the real acorn parser
    const repositories = repositoryOverride || (ß.isArray?.(ß.REPOSITORIES) ? ß.REPOSITORIES : [ß.CWD]);
    const moduleMap = buildModuleMap(repositories);
    const collOf = (m) => moduleMap.get(m)?.collection;
    const factoryMap = buildFactoryMap(moduleMap); // ß.<name> -> owning module (service factories)
    const factoryNames = new Set(factoryMap.keys());

    const edges = new Map();
    const declared = new Map();
    const bare = [];
    const dynamicSites = [];
    const kernelEdges = []; // getModuleContext/getModuleExports/resolveRunner with a LITERAL module — real static edges
    const kernelDynamic = []; // dynamic ß.ModuleManager dispatch (resolveRunner/listSurface/var-arg) — the audited exemption
    const factoryEdges = []; // ß.<factory> usage — module-owned service-factory deps (report-only, not in FATAL graph)
    let parseErrors = 0;
    let discoveredFiles = 0;
    let parsedFiles = 0;
    let readErrors = 0;
    const parseFailures = []; // relative paths — surfaced in integrity reasons (fail-closed)
    const readFailures = [];

    for (const [owner, info] of moduleMap) {
        const files = [];
        walkFiles(info.dir, files);
        discoveredFiles += files.length;
        for (const file of files) {
            let src;
            try { src = fs.readFileSync(file, "utf8"); } catch { readErrors++; readFailures.push(path.relative(ß.CWD, file)); continue; }
            let ast;
            try { ast = acornParse(src, { ecmaVersion: "latest", sourceType: "module", locations: true }); } catch {
                // CLI eval-snippet fallback: script/ files (e.g. the migration runbooks) use a
                // top-level `return`, which is valid for `var/cli eval` but not module grammar.
                // Parse them with allowReturnOutsideFunction so their ß usage is still scanned
                // and they count as parsed — only a file failing BOTH grammars is a parse error.
                try { ast = acornParse(src, { ecmaVersion: "latest", sourceType: "module", locations: true, allowReturnOutsideFunction: true }); } catch { parseErrors++; parseFailures.push(path.relative(ß.CWD, file)); continue; }
            }
            parsedFiles++;
            const { ingress, consumers, kernel, factories } = extractFromAst(ast, factoryNames);
            for (const t of ingress) {
                if (!declared.has(owner)) declared.set(owner, new Set());
                declared.get(owner).add(t);
                if (moduleMap.has(t) && t !== owner) addEdge(edges, owner, t);
            }
            for (const c of consumers) {
                if (c.dynamic) { dynamicSites.push({ file: path.relative(ß.CWD, file), line: c.line, kind: c.kind }); continue; }
                if (c.target === owner || !moduleMap.has(c.target)) continue;
                addEdge(edges, owner, c.target);
                bare.push({ file: path.relative(ß.CWD, file), line: c.line, kind: c.kind, owner, target: c.target, cross: collOf(owner) !== collOf(c.target), ctx: contextBearing(file) });
            }
            for (const k of kernel) {
                // A literal-target getModuleContext/getModuleExports/resolveRunner is a REAL cross-module
                // edge — fold it into the same graph so cycle/pyramid enforcement covers it (no free pass).
                if (k.dynamic) { kernelDynamic.push({ file: path.relative(ß.CWD, file), line: k.line }); continue; }
                if (k.target === owner || !moduleMap.has(k.target)) continue;
                addEdge(edges, owner, k.target);
                kernelEdges.push({ file: path.relative(ß.CWD, file), line: k.line, owner, target: k.target, cross: collOf(owner) !== collOf(k.target) });
            }
            for (const f of factories) {
                // Report-only: a ß.<factory> usage is a real dep on the owning module, but service
                // factories are not yet closed, so these stay OUT of the FATAL graph (`edges`).
                const target = factoryMap.get(f.factory);
                if (!target || target === owner || !moduleMap.has(target)) continue;
                factoryEdges.push({ file: path.relative(ß.CWD, file), line: f.line, owner, target, factory: f.factory, cross: collOf(owner) !== collOf(target) });
            }
        }
    }
    for (const b of bare) b.declared = !!declared.get(b.owner)?.has(b.target);

    // Enforced graph (FATAL): ingress + kernel only. Its cycles gate the boot. Tarjan SCC — accurate
    // membership, not the old DFS-revisit heuristic (which flagged sinks like socketio as cyclic).
    const enforcedGroups = cycleGroupsOf(edges);
    const cyclic = new Set(enforcedGroups.flat());
    // Full graph (report-only): + service-factory edges. Honest ranks + latent cycles the enforced
    // graph can't see — the canaries (fox-resources@0) for what the service-factory phase will turn
    // into real cycles once those globals are closed.
    const fullEdges = new Map();
    for (const [a, set] of edges) fullEdges.set(a, new Set(set));
    for (const fe of factoryEdges) if (moduleMap.has(fe.owner) && moduleMap.has(fe.target)) addEdge(fullEdges, fe.owner, fe.target);
    const { rank } = computeRanks(fullEdges, moduleMap.keys());
    const latentCycleGroups = cycleGroupsOf(fullEdges).filter((g) => !g.every((m) => cyclic.has(m)));
    const latentCycles = [...new Set(latentCycleGroups.flat())].filter((m) => !cyclic.has(m));

    const crossBare = bare.filter((b) => b.cross);
    // Fail-closed integrity: ANY unexpected omission degrades — a file the scan could not
    // read or parse may contain violating edges, so a partial scan must never claim ENFORCED
    // (previously 7 unparseable files still reported ENFORCED). The parse fallback above
    // keeps legitimate CLI snippets out of parseErrors; whatever remains is a real defect.
    const integrityReasons = [];
    if (moduleMap.size === 0) integrityReasons.push("module map is empty");
    if (parsedFiles === 0) integrityReasons.push("parsed file count is zero");
    if (readErrors > 0) integrityReasons.push("unreadable file(s): " + readFailures.join(", "));
    if (parseErrors > 0) integrityReasons.push("unparseable file(s): " + parseFailures.join(", "));
    if (parsedFiles + parseErrors + readErrors !== discoveredFiles) integrityReasons.push("scan accounting mismatch: " + parsedFiles + " parsed + " + parseErrors + " parse-failed + " + readErrors + " read-failed !== " + discoveredFiles + " discovered");
    const integrityOk = integrityReasons.length === 0;
    const report = {
        modules: moduleMap.size,
        parseErrors,
        parseFailures,
        readErrors,
        readFailures,
        discoveredFiles,
        parsedFiles,
        integrity: {
            ok: integrityOk,
            status: integrityOk ? "ENFORCED" : "DEGRADED",
            reasons: integrityReasons,
        },
        ingressEdges: [...declared.values()].reduce((s, set) => s + set.size, 0),
        kernelEdges: kernelEdges.length,
        kernelEdgesCross: kernelEdges.filter((k) => k.cross).length,
        // Distinct module->module pairs — the architecturally meaningful count. kernelEdges/
        // kernelEdgesCross above count CALL-SITES (one module->target dep reached from N places
        // inflates them); the pyramid only cares about the distinct edges, so report both.
        kernelEdgesDistinct: new Set(kernelEdges.map((k) => k.owner + ">" + k.target)).size,
        kernelEdgesCrossDistinct: new Set(kernelEdges.filter((k) => k.cross).map((k) => k.owner + ">" + k.target)).size,
        kernelDynamicCalls: kernelDynamic.length,
        totalGraphEdges: [...edges.values()].reduce((s, set) => s + set.size, 0),
        // Service factories (report-only — NOT in the FATAL graph). The heaviest, previously-invisible
        // edges; their distinct/cross counts + the latent cycles they reveal are the honest picture.
        serviceFactoriesTracked: factoryMap.size,
        serviceFactoryEdges: factoryEdges.length,
        serviceFactoryEdgesDistinct: new Set(factoryEdges.map((f) => f.owner + ">" + f.target)).size,
        serviceFactoryEdgesCrossDistinct: new Set(factoryEdges.filter((f) => f.cross).map((f) => f.owner + ">" + f.target)).size,
        serviceFactoryHubs: hubs(factoryEdges), // most-depended-on factory owners (inbound count)
        latentCycles, // modules drawn into a cycle ONLY once service-factory edges are added — Phase-4 fuses
        latentCycleGroups, // the actual SCCs (each a mutually-dependent group) — accurate, Tarjan-derived
        serviceFactoryEdgeList: factoryEdges,
        bareConsumers: bare.length,
        byKind: [...KINDS].reduce((o, k) => { o[k] = bare.filter((b) => b.kind === k).length; return o; }, {}),
        crossCollection: crossBare.length,
        intraCollection: bare.length - crossBare.length,
        crossMigratable: crossBare.filter((b) => b.ctx).length,
        crossBlocked: crossBare.filter((b) => !b.ctx).length,
        silentCouplings: bare.filter((b) => !b.declared).length,
        dynamicSites: dynamicSites.length,
        cycles: [...cyclic],
        cycleGroups: enforcedGroups, // SCCs in the ENFORCED graph (must stay empty — the FATAL invariant)
        // Declared this.ingress edges as owner->target pairs (for hierarchy/graph tooling).
        ingressEdgeList: [...declared].flatMap(([owner, set]) => [...set].filter((t) => moduleMap.has(t)).map((target) => ({ owner, target, cross: collOf(owner) !== collOf(target) }))),
        crossBareList: crossBare,
        kernelEdgeList: kernelEdges,
        crossTargetHubs: hubs(crossBare),
        rankDraft: [...rank.entries()].sort((a, b) => a[1] - b[1]).map(([m, r]) => ({ module: m, rank: r, collection: collOf(m) })),
    };

    // The two-line report is identical on every thread (a static repo-wide scan). Only the
    // canonical caller — the admin boot gate — logs it; the doctag hierarchy generator and
    // the pyramid selftest pass quiet:true and consume the returned object silently, so the
    // boot log carries ONE report, not three.
    if (!quiet) {
        if (!report.integrity.ok) {
            ß.error("Namespace scan DEGRADED — closed-namespace enforcement cannot be trusted:", report.integrity.reasons.join("; "));
        }
        ß.notice("¤¤&en Namespace scan ¤¤&hu Névtér vizsgálat ¤¤:",
            `${report.modules} modules; ${report.parsedFiles}/${report.discoveredFiles} files parsed; ${report.bareConsumers} bare consumers; distinct edges: ${report.ingressEdges} ingress + ${report.kernelEdgesDistinct} getModuleContext (${report.kernelEdgesCrossDistinct} cross-collection, from ${report.kernelEdges} call-sites); ${report.kernelDynamicCalls} dynamic dispatch (exempt); ${report.cycles.length} in cycles (${report.integrity.status})`);
        ß.notice("¤¤&en Service factories (report-only) ¤¤&hu Szolgáltatás-gyárak ¤¤:",
            `${report.serviceFactoriesTracked} tracked; ${report.serviceFactoryEdgesDistinct} distinct edges (${report.serviceFactoryEdgesCrossDistinct} cross-collection) from ${report.serviceFactoryEdges} call-sites; ${report.latentCycles.length} modules in LATENT cycles (would trip the gate once these globals are closed — Phase 4)`);
    }
    if (verbose) for (const b of crossBare.sort((a, c) => Number(a.ctx) - Number(c.ctx))) ß.log(`  ${b.ctx ? "MIGRATABLE" : "BLOCKED   "} ${b.owner} -> ß.${b.kind}.${b.target}  ${b.file}:${b.line}${b.declared ? "" : "  [undeclared]"}`);
    if (verbose) for (const k of kernelEdges.filter((e) => e.cross)) ß.log(`  KERNEL     ${k.owner} -> getModuleContext(${k.target})  ${k.file}:${k.line}`);
    if (verbose) for (const h of report.serviceFactoryHubs) ß.log(`  FACTORY-HUB  ß.* of ${h.target}  <- ${h.inbound} call-sites`);
    if (verbose) for (const g of report.latentCycleGroups) ß.log(`  LATENT CYCLE  { ${g.join(" <-> ")} }`);

    return report;
}

function hubs(list) {
    const m = {};
    for (const b of list) m[b.target] = (m[b.target] || 0) + 1;
    return Object.entries(m).sort((a, b) => b[1] - a[1]).map(([target, n]) => ({ target, inbound: n }));
}
