// @DOC Finds the selftests that read a collection or a fixture file through the code graph, each with its full path, and the tests that are kept because the graph cannot prove what they read.
//
// selftest-resource-impact.mjs asks once per resource event. A test is selected for one of these reasons, the strongest first:
//   reached   the test, or code that it depends on, holds the access;
//   kept      its module holds the access, and the graph does not prove what the test reads;
//   computed  it depends on code that opens a collection with a computed name, which can be this one.
// A test that is proven to read something else is never selected. Only a reached or a kept test of a real access shows
// that the readers of a resource are known (`established`).
import path from "node:path";
import { definitionSeeds, programDefinitions } from "./format-sources.mjs";
import { isSelftestFile, moduleOfFile, normalizeImportTarget } from "./selftest-graph.mjs";
import { traceFromSeed } from "./selftest-impact.mjs";
import { publicPath } from "./selftest-paths.mjs";

// The edges that a test runs itself. A factory, ingress or hook edge needs ß or `this`, which already ends the proof.
const FOLLOWED = /^(import|wiring:|rpc:)/;
const IN_DOCUMENTS = /^[^/]+\/[^/]+\/documents\//;

// The path that a fileRef names. No extension is added, unlike for an import: it can be a directory.
const refTarget = (from, ref) => path.posix.join(path.posix.dirname(from), ref).replace(/\/$/, "");

export function createResourceReaders({ inventory, graph }) {
    const inv = graph?.inv;
    const tests = Object.entries(inventory?.threads ?? {}).flatMap(([thread, info]) =>
        Object.entries(info.tests ?? {}).map(([key, t]) => ({ thread, key, module: t.module, source: t.source })),
    );
    const testNode = (rec, edge) => ({ node: rec.thread + ":" + rec.key, edge });
    const dataOf = (file) => inv?.info.get(file)?.dataAccess;
    const computedIn = (file) => dataOf(file)?.collections.find((site) => site.collection === null);
    const definitions = inv
        ? [
              ...programDefinitions(inv, null).flatMap((d) => d.files.map((file) => ({ collection: d.key, file }))),
              ...definitionSeeds(inv).map((s) => ({ collection: s.name, file: s.file })),
          ]
        : [];
    // Module -> its first file outside the selftests that opens a collection with a computed name.
    const computedModules = new Map();
    for (const file of inv?.info.keys() ?? []) {
        const module = moduleOfFile(file)?.module;
        if (module && !computedModules.has(module) && !isSelftestFile(file) && computedIn(file)) computedModules.set(module, file);
    }

    // What hides a read in one file, or null: the file names everything that it reads.
    const hiddenIn = (file) => {
        if (file.endsWith(".json")) return null;
        const info = inv?.info.get(file);
        if (!info?.dataAccess) return "it could not be analysed";
        if (info.dataAccess.opaque) return info.dataAccess.opaque;
        // An edge that the graph leaves open has no end to follow, whatever the file shows.
        if (info.open.length > 0) return info.open[0].reason + " in line " + info.open[0].line;
        if (info.unresolved.length > 0) return info.unresolved[0].reason + " in line " + info.unresolved[0].line;
        if (info.dataAccess.fileRefs.some((ref) => refTarget(file, ref).startsWith(".."))) return "a file outside the tree";
        if ([...info.imports, ...info.dynamic, ...info.dataAccess.imports].some((spec) => /^\.\.?\//.test(spec) && !inv.files.has(normalizeImportTarget(file, spec, inv.files))))
            return "an import without a file";
        return info.wiring.some((w) => !inv.index.wired.has(w.module + "\0" + w.kind + "\0" + w.name)) ? "a wired function without a file" : null;
    };
    const closures = new Map();
    // { unproven: reason|null, computed: file|null } of everything that one test file runs.
    const closureOf = (source) => {
        if (closures.has(source)) return closures.get(source);
        const files = new Set([source]);
        for (const file of files) for (const edge of graph?.forward.get(file) ?? []) if (FOLLOWED.test(edge.kind)) files.add(edge.to);
        const hidden = [...files].find((file) => hiddenIn(file) !== null);
        const closure = { unproven: hidden ? hiddenIn(hidden) + " of " + publicPath(hidden) : null, computed: [...files].find(computedIn) ?? null };
        closures.set(source, closure);
        return closure;
    };

    const traces = new Map();
    const traceOf = (file, edge) => {
        const id = file + "\0" + edge;
        if (!traces.has(id)) traces.set(id, traceFromSeed(file, edge, [graph], Infinity)); // no depth limit: closureOf() has none
        return traces.get(id);
    };

    // Each result is { rec, edges, note, established }: the path after the resource, and why an unproven test stays.
    function collect() {
        const found = new Map();
        const add = (rec, edges, { note = null, established = false } = {}) => {
            const id = rec.thread + "\0" + rec.key;
            const old = found.get(id);
            if (!old || (established && !old.established)) found.set(id, { rec, edges, note, established });
        };
        // The tests that reach `file`, then the unproven tests of each module that does. skip: the first step is the resource.
        // via: the steps between the resource and `file`. own false: a test file that holds the access keeps no other test.
        const addAccess = (file, edge, { skip = 0, via: before = [], reach = true, own: keepOwn = true, established = true } = {}) => {
            const start = { path: [{ node: file, edge }], threads: null };
            const { visited, affectedModules } = reach ? traceOf(file, edge) : { visited: new Map(), affectedModules: new Map() };
            for (const rec of tests) {
                const steps = visited.get(rec.source)?.path;
                if (steps) add(rec, [...before, ...steps.slice(skip, -1), testNode(rec, steps.at(-1).edge)], { established });
            }
            const own = moduleOfFile(file)?.module;
            const modules = new Map(affectedModules);
            if (own && keepOwn && !modules.has(own)) modules.set(own, start);
            for (const rec of tests) {
                const via = modules.get(rec.module);
                const { unproven } = via ? closureOf(rec.source) : {};
                if (!unproven || (via.threads !== null && !via.threads.has(rec.thread))) continue;
                add(rec, [...before, ...via.path.slice(skip), testNode(rec, "module-test")], { note: "kept, what it reads is not proven: " + unproven, established });
            }
        };
        return { found, add, addAccess };
    }

    // The files that name this data file or a directory above it: [file, "file-reference"]. `file` is a public path.
    const references = [...(inv?.info ?? [])].flatMap(([from, info]) => (info.dataAccess?.fileRefs ?? []).map((ref) => [from, refTarget(from, ref)]));
    const referrers = (file) => references.filter(([, target]) => publicPath(target) === file || file.startsWith(target + "/")).map(([from]) => [from, "file-reference"]);
    const importers = (file) =>
        [...(graph?.reverse ?? [])].flatMap(([target, edges]) =>
            IN_DOCUMENTS.test(target) && publicPath(target) === file ? edges.filter((edge) => edge.kind === "import").map((edge) => [edge.from, "import"]) : [],
        );

    // Code that builds a path shows only the name of the file. The public path of a seed has the real name.
    const namers = (file) => [...(inv?.info ?? [])].filter(([, info]) => info.dataAccess?.fileNames.includes(path.posix.basename(file))).map(([from]) => [from, "file-name"]);

    // The tests that read a definition seed as a file. A data file that imports the seed is a step on the way to them.
    function addSeedFile({ addAccess }, seed) {
        const steps = [{ file: seed, via: [] }];
        const seen = new Set([seed]);
        for (const { file, via } of steps) {
            for (const [from, edge] of [...referrers(file), ...importers(file), ...namers(file)]) {
                if (seen.has(publicPath(from))) continue;
                seen.add(publicPath(from));
                if (IN_DOCUMENTS.test(from)) steps.push({ file: publicPath(from), via: [...via, { node: from, edge }] });
                else addAccess(from, edge, { via, own: false, established: false });
            }
        }
    }

    function addComputed({ add }) {
        for (const rec of tests) {
            const { unproven, computed } = closureOf(rec.source);
            const file = computed ?? (unproven && computedModules.get(rec.module));
            if (!file) continue;
            const note = "kept, line " + computedIn(file).line + " of " + publicPath(file) + " opens a collection with a computed name";
            add(rec, file === rec.source ? [testNode(rec, "computed-collection")] : [{ node: file, edge: "computed-collection" }, testNode(rec, "computed-consumer")], { note });
        }
    }

    function addCollections(result, names) {
        if (names.size === 0) return;
        for (const [file, info] of inv?.info ?? []) {
            // format-sites.mjs also follows a handle that a constant holds, so its side is the better one.
            const site = (info.dbSites ?? []).find((s) => names.has(s.collection)) ?? info.dataAccess?.collections.find((s) => names.has(s.collection));
            if (site) result.addAccess(file, site.side);
        }
        // The module of a definition has the tests of its format. Its file opens nothing, so it establishes no reader.
        for (const d of definitions) if (names.has(d.collection)) result.addAccess(d.file, "definition", { reach: false, established: false });
        addComputed(result);
    }

    return {
        tests,
        testNode,
        unproven: (rec) => closureOf(rec.source).unproven,
        ofCollections(names) {
            const result = collect();
            addCollections(result, names);
            return [...result.found.values()];
        },
        // The readers of a definition seed. The tests that read the file do not show who reads the collection (established).
        ofSeed(file, names) {
            const result = collect();
            addSeedFile(result, file);
            addCollections(result, names);
            return [...result.found.values()];
        },
        // `file` is the public path of the fixture. The graph knows the real one.
        ofFixture(file, names) {
            const result = collect();
            if (!inv) return [];
            const known = new Set([...inv.files, ...graph.reverse.keys()]);
            for (const [from, edge] of referrers(file)) result.addAccess(from, edge);
            result.addAccess([...known].find((name) => publicPath(name) === file) ?? file, "module-fixture", { skip: 1 });
            addCollections(result, names);
            return [...result.found.values()];
        },
    };
}
