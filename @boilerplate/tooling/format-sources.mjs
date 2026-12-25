// @DOC The candidate side of the database-format contract: every program definition and definition seed of a tree, the definition closure each depends on, and whether a change set changed it, possibly changed it or left it unchanged.
//
// contract-plan.mjs (rollout and gate) calls definitionSources(); format-plan.mjs compares its result with the live
// evidence. The definition closure (createClosures) holds the files a definition's value can come from; the composition
// set is counted beside it. An edge with a computed target makes the definition open, within the scope of that edge.
// Decision: only an unchanged definition is equal to live. An open definition reads "possibly changed" when a changed
// participant code file lies outside its own closure and the composition set and inside the scope of one of its open
// edges (auditor note P7, finding I1). Rules: @boilerplate/documentation/format-contracts.md.
import fs from "node:fs";
import path from "node:path";
import { participant } from "./contract-inventory.mjs";
import { createEvaluator, mergeValues } from "./format-static.mjs";

const CODE = /\.(mjs|js|vue|json)$/;
const COLLECTION = /-(general|loaders|modules)$/;
// The composition set: the code that turns a definition into a format for every pattern. A change here changes stored
// and seeded formats without any definition document changing. getCollectionsFormat* builds the `collections`
// meta-collection's format through a computed ModuleManager lookup (auditor note P6).
const COMPOSITION_DIRS = /^(format-templates|datafields|datafield-templates|collections-functions)(@.+)?$/;
const COMPOSITION_FILES = /^[^/]+\/[^/]+\/run\/(collectionsDocumentProcessor|getCollectionsFormat[^/]*)\.mjs$/;
export function inComposition(rel) {
    const segs = rel.split("/");
    return (
        rel.startsWith("@boilerplate-loaders/database-patterns/") ||
        rel.endsWith("/collections/run/collectionsDocumentDefinition.mjs") ||
        (COLLECTION.test(segs[0]) && COMPOSITION_DIRS.test(segs[2] ?? "")) ||
        COMPOSITION_FILES.test(rel)
    );
}
// A changed datafields/<order>.<fieldtype>.mjs reaches only the formalizations that use that fieldtype.
export const fieldtypeOf = (rel) => (/\/datafields(@[^/]+)?\/datafields\/\d+\.([^/.]+)\.mjs$/.exec(rel) ?? [])[2] ?? null;

// Program definitions: <collection>/<module>/<pattern>[@mode]/<key>.mjs and <pattern>/<key>/<order>.mjs, per pattern and key.
export function programDefinitions(inv, dev) {
    const patterns = new Set([...inv.files].filter((f) => /^[^/]+\/[^/]+\/patterns\/[^/]+\.mjs$/.test(f)).map((f) => path.posix.basename(f, ".mjs")));
    const mode = (s) => s === undefined || dev === null || (s === "dev" ? dev : s === "prod" ? !dev : true);
    const out = new Map();
    for (const rel of inv.files) {
        const segs = rel.split("/");
        if (!/-modules$/.test(segs[0]) || segs.length < 4 || segs.length > 5 || !rel.endsWith(".mjs") || !participant(rel)) continue;
        const [pattern, suffix] = segs[2].split("@");
        if (!patterns.has(pattern) || !mode(suffix) || !mode(segs[1].split("@")[1])) continue;
        const key = segs.length === 4 ? segs[3].split(".")[0] : segs[3];
        const id = pattern + "\0" + key;
        if (!out.has(id)) out.set(id, { pattern, key, files: [] });
        out.get(id).files.push(rel);
    }
    return [...out.values()];
}

// Definition seeds: <module>/documents/{<db>.collections,collections,.collections}/<name>.{json,mjs}. null database: the default.
export function definitionSeeds(inv) {
    const out = [];
    for (const rel of inv.files) {
        const m = /^[^/]+\/[^/]+\/documents\/(([^/]*)\.collections|collections)\/([^/]+)\.(json|mjs)$/.exec(rel);
        if (m && participant(rel)) out.push({ file: rel, database: m[2] ? m[2] : null, name: m[3] });
    }
    return out;
}

// The definition closure: one breadth-first walk per definition; each file's edges are computed once.
// Decision (auditor finding I1): only the edges a builder's value can come through are followed transitively (relative
// imports, wiring, literal hooks, literal ModuleManager wiring). The publisher or assigner of a global the walk reads
// and the entry files of the definition's own module (and of a literally named module) are dependencies, but they are
// not walked: following them reaches the module loaders and, through them, the whole tree, so that every change would
// read as a format change. A literal folder loader is an open edge scoped to that directory name, not its file list.
export function createClosures(inv) {
    const { index } = inv;
    const entriesOf = new Map();
    for (const [k, v] of index.entries) entriesOf.set(k.split("/")[1].replace(/@(dev|prod)$/, ""), [...(entriesOf.get(k.split("/")[1].replace(/@(dev|prod)$/, "")) ?? []), ...v]);
    const memo = new Map();
    function edges(file) {
        if (memo.has(file)) return memo.get(file);
        const out = { walk: [], ends: [], open: [] };
        const found = inv.info.get(file);
        for (const spec of [...(found?.imports ?? []), ...(found?.dynamic ?? [])])
            if (/^\.\.?\//.test(spec)) out.walk.push(path.posix.normalize(path.posix.join(path.posix.dirname(file), spec)));
        for (const w of found?.wiring ?? []) out.walk.push(...(index.wired.get(w.module + "\0" + w.kind + "\0" + w.name) ?? []));
        for (const h of found?.hooks ?? []) out.walk.push(...(index.hookFiles.get(h) ?? []));
        for (const g of found?.globals ?? []) out.ends.push(...(index.publishers.get(g) ?? index.assigners.get(g) ?? []));
        for (const m of found?.modules ?? []) out.ends.push(...(entriesOf.get(m) ?? []));
        for (const d of found?.folders ?? []) out.open.push({ reason: "folder loader reads " + d + "/", scope: "dir:" + d, file, line: 0 });
        // Tests, harnesses and tooling run outside the threads: their computed edges reach no live definition.
        if (participant(file)) out.open.push(...(found?.open ?? []));
        memo.set(file, out);
        return out;
    }
    // { files, open }: the closure of a set of definition files and the open edges of its walked files.
    function definitionClosure(starts) {
        const files = new Set();
        const open = [];
        const own = starts[0]?.split("/") ?? [];
        const ends = [...(index.entries.get(own[0] + "/" + own[1]) ?? [])];
        const walked = new Set();
        const queue = [...starts];
        while (queue.length > 0) {
            const file = queue.pop();
            if (walked.has(file) || !inv.files.has(file)) continue;
            walked.add(file);
            files.add(file);
            const e = edges(file);
            queue.push(...e.walk);
            ends.push(...e.ends);
            open.push(...e.open);
        }
        for (const f of ends) if (inv.files.has(f)) files.add(f);
        return { files, open };
    }
    return { definitionClosure };
}

// Whether an open edge of the given scope can reach a file (format-sites.mjs names the scopes).
export function reaches(scope, rel, index) {
    const segs = rel.split("/");
    const dir = (segs[2] ?? "").split("@")[0];
    if (scope === "any") return true;
    if (scope === "hooks") return segs.length === 4 && dir === "hooks";
    if (scope === "module") return (segs.length === 3 && /^module(@[^.]+)?\.mjs$/.test(segs[2])) || (segs.length === 4 && /^(fun|run|store|commands)$/.test(dir));
    if (scope.startsWith("wired:")) return segs.length === 4 && dir + "/" + segs[3].split(".")[0].split("@")[0] === scope.slice(6);
    if (scope === "global") return (segs.length === 3 && /^ß\./.test(segs[2])) || [...index.assigners.values()].some((files) => files.includes(rel));
    return scope.startsWith("dir:") && segs.length >= 4 && dir === scope.slice(4);
}

// Per program definition and seed: state changed | possibly | unchanged, with the path that decided it.
// options.dev: true or false when the registry says, null when unknown (both mode trees count).
export function definitionSources({ inv, changes, root, parser, deployed = true, dev = null }) {
    const changed = changes.filter((c) => c.kind !== "D").map((c) => c.name);
    const delta = new Set(changes.map((c) => c.name));
    const composition = [...delta].filter(inComposition);
    const participantCode = changed.filter((p) => CODE.test(p) && participant(p) && !inComposition(p));
    const { definitionClosure } = createClosures(inv);
    const evaluator = createEvaluator({ root, parser, index: inv.index, files: inv.files });
    // Core database/run/initDefinition applies the definition's format, then calls the pattern module's own
    // run/initDefinition. A pattern that calls format.set there (foxaction: its fixed action schema, taken from a
    // module-context holder that another module fills) replaces the program format. That file joins the closure,
    // and the static format reads unknown: the value is not in the source tree.
    const setsFormat = new Map();
    const patternInit = (pattern) => {
        if (!setsFormat.has(pattern))
            setsFormat.set(
                pattern,
                (inv.index.wired.get(pattern + "\0run\0initDefinition") ?? []).filter((f) => /\.format\.set\(/.test(readText(root, f))),
            );
        return setsFormat.get(pattern);
    };
    const definitions = programDefinitions(inv, dev).map((d) => {
        const init = patternInit(d.pattern);
        const { files, open } = definitionClosure([...d.files, ...init]);
        const inside = deployed ? [...delta].find((p) => files.has(p)) : d.files[0];
        const viaComposition = composition[0];
        let edge;
        const outside = participantCode.find((p) => !files.has(p) && (edge = open.find((o) => reaches(o.scope, p, inv.index))));
        const state = inside || viaComposition ? "changed" : outside ? "possibly" : "unchanged";
        const via = inside ?? viaComposition ?? (outside ? "unattributed " + outside + " (open: " + edge.reason + " at " + edge.file + ":" + edge.line + ")" : null);
        const value = () => {
            const v = staticDefinition(evaluator, d);
            return init.length === 0 ? v : { ...v, format: { $opaque: "the " + d.pattern + " pattern sets the format in " + init[0] } };
        };
        return { ...d, closure: files, open, state, via, value };
    });
    const seeds = definitionSeeds(inv).map((s) => ({
        ...s,
        state: !deployed || delta.has(s.file) ? "changed" : "unchanged",
        value: () => (s.file.endsWith(".json") ? jsonSeed(root, s.file) : evaluator.evaluateExport(s.file)),
    }));
    const needsEvidence = definitions.some((d) => d.state !== "unchanged") || seeds.some((s) => s.state === "changed") || composition.length > 0;
    return { definitions, seeds, composition, needsEvidence };
}

// The loader's merge: one key per file "#<index>:<module>/<pattern>/<file>", sorted as text, ß.merge in that order.
function staticDefinition(evaluator, d) {
    const keyed = d.files.map((rel) => {
        const segs = rel.split("/");
        const sub = segs.length === 5;
        const n = Number(segs[4]?.split(".")[0]);
        const index = sub ? 10000 + (Number.isFinite(n) && segs[4].split(".")[0] !== "" ? n : (evaluator.exportIndex(rel) ?? 1000)) : (evaluator.exportIndex(rel) ?? 10000);
        return { order: "#" + index + ":" + segs[1] + "/" + segs.slice(2).join("/"), rel };
    });
    keyed.sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0));
    return keyed.reduce((acc, k) => mergeValues(acc, evaluator.evaluateExport(k.rel)), {});
}

function readText(root, rel) {
    try {
        return fs.readFileSync(path.join(root, rel), "utf8");
    } catch {
        return "";
    }
}

function jsonSeed(root, rel) {
    try {
        return JSON.parse(fs.readFileSync(path.join(root, rel), "utf8"));
    } catch (error) {
        return { $opaque: "unreadable seed " + rel + ": " + error.message };
    }
}
