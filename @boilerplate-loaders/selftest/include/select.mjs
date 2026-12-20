// @DOC Selftest selection — which registered tests a run holds, which it reports skipped and why, and the filter grammar (substring or `=exact`) shared by run() and plan()

// A filter is a string or a list of strings; a test runs when ANY of them matches its key. A plain filter is
// a substring of the key (`assets/` selects the module, the CLI's historical form); `=<module>/<name>` matches
// that key only, so naming one test never also picks up `<name>-2`. No filter, or only empty ones, selects all,
// except under `includeTreeWide` (see selection()).
export function filterList(filter) {
    const list = Array.isArray(filter) ? filter : [filter];
    return list.filter((f) => typeof f === "string" && f !== "" && f !== "=");
}

export function matches(key, filters) {
    if (filters.length === 0) return true;
    return filters.some((f) => (f.startsWith("=") ? key === f.slice(1) : key.includes(f)));
}

// Why a held test is reported skipped rather than run, or undefined. An external test on an ephemeral instance
// outranks the rest, because no flag can make it run there; then a destructive test outranks a benchmark, a
// benchmark a heavy test, so a report names the strongest reason once.
function skipReason(t, { destructive, benchmarks, skipHeavy, ephemeral }) {
    if (t.external && ephemeral) return "external: " + t.external;
    if (t.destructive && !destructive) return "destructive; runs only with --destructive";
    if (t.benchmark && !benchmarks) return "benchmark; runs only with --benchmarks";
    if (t.heavy && skipHeavy) return "heavy; left out of a per-issue module run (--skip-heavy), the full suite runs it: " + t.heavy;
    return undefined;
}

// The phases of the stage driver's whole-suite run (@boilerplate/tooling/stage-selftest-run.mjs). Unlike the boot
// tester's "isolated", they keep every module's registration order, inside a phase and across the three: `lead` is a
// module's isolated tests before its first other test, `tail` those after its last one, `middle` everything else,
// with every skip entry. A wholly isolated module is all lead. So only isolated tests ever run on several threads at once.
export const ORDERED_PHASES = Object.freeze(["lead", "middle", "tail"]);
function orderedPhase({ results, items }, serialModules, phase) {
    const span = new Map(); // module → [first, last] index of its tests that are not isolated
    for (const { index, t } of items) {
        if (t.isolated && !t.serial && !serialModules.has(t.module)) continue;
        span.set(t.module, [span.get(t.module)?.[0] ?? index, index]);
    }
    const phaseOf = ({ index, t }) => {
        const [first, last] = span.get(t.module) ?? [Infinity, Infinity];
        return index < first ? "lead" : index > last ? "tail" : "middle";
    };
    const held = new Map(items.filter((item) => phaseOf(item) === phase).map((item) => [item.index, item.t]));
    const kept = { results: [], items: [] };
    for (const [index, entry] of results.entries()) {
        if (entry ? phase !== "middle" : !held.has(index)) continue;
        if (!entry) kept.items.push({ index: kept.results.length, t: held.get(index) });
        kept.results.push(entry);
    }
    return kept;
}

// Selection for one run on `thread`: `results` in registration order holds a skip entry or null (a slot the
// scheduler fills), `items` the tests to run as `{ index, t }`. See execute() in ß.selftest.mjs for `phase`,
// `once` and `everywhere`; a module declared serial (selftest.json) keeps its tests out of the isolated phase.
// `ephemeral` is the instance kind (ß.selftest.mjs fills it from ß.EPHEMERAL_INSTANCE); it stays an option so
// this module reads no global and the runner's contract test can drive both kinds.
// `includeTreeWide` (the modules tier's --tree-wide) also holds a `treeWide` test whose module no filter selects,
// unless it is heavy or `ownDriveOnly`: the guards pulled into every module drive share a ~20 s budget (module.md),
// so a costlier one runs only where a filter selects it and in the full suite. Neither is a skip reason here, so a
// filter that selects an ownDriveOnly guard runs it. With no filter it holds only the pulled-in guards; without
// includeTreeWide an empty filter still selects everything.
export function selection(tests, serialModules, options, thread) {
    const { filter, destructive = false, benchmarks = false, everywhere = false, skipHeavy = false, ephemeral = false, includeTreeWide = false, phase } = options;
    const filters = filterList(filter);
    const results = [];
    const items = [];
    for (const [key, t] of tests) {
        const byFilter = filters.length > 0 ? matches(key, filters) : !includeTreeWide;
        const byGuard = includeTreeWide && Boolean(t.treeWide) && !t.heavy && !t.ownDriveOnly;
        if (!byFilter && !byGuard) continue;
        if (t.once && t.once !== thread && !everywhere) continue;
        const isolated = Boolean(t.isolated) && !serialModules.has(t.module);
        if (phase === "isolated" && !isolated) continue;
        if (phase === "shared" && isolated) continue;
        const reason = skipReason(t, { destructive, benchmarks, skipHeavy, ephemeral });
        if (reason) {
            results.push({ test: key, skipped: true, reason, ms: 0 });
            continue;
        }
        items.push({ index: results.length, t: { ...t, key, serial: Boolean(t.serial) || t.destructive, group: phase === "isolated" ? key : t.module } });
        results.push(null);
    }
    return ORDERED_PHASES.includes(phase) ? orderedPhase({ results, items }, serialModules, phase) : { results, items };
}

// What a run with these options would hold, in registration order, without running anything or taking the
// lease: `{ test, run: true, module }` for a test it would run, the skip entry for one it would report skipped.
export function plan(tests, serialModules, options, thread) {
    const { results, items } = selection(tests, serialModules, options, thread);
    for (const { index, t } of items) results[index] = { test: t.key, run: true, module: t.module };
    return results;
}
