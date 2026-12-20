// @DOC Comparison of observed calls with public selftest-code-impact/v1 results, for selftest-observation-report.mjs: sizes and causes of the static selections, calls that belong to no test, and what was observed at each open edge.
//
// Plain data in, plain data out: nothing here reads the tree or knows the code graph. What the graph can add comes in `detail`.
import { codePointCompare } from "./release-receipt.mjs";
import { staticUncertainties, unionObservations } from "./selftest-observation.mjs";

export const REPORT_SCHEMA = "selftest-observation-report/v1";
const IMPACT_SCHEMA = "selftest-code-impact/v1";
const OPEN_REASON = "open-dynamic-dependency";
// Uncertainties of a diff that an input would answer. The rest is a property of the change.
const MISSING_INPUTS = new Set(["absent-baseline", "incompatible-baseline", "unknown-prior-config"]);
const UNKNOWN = Object.freeze({ label: "unknown", targets: [] });

export const isFile = (target) => /^[^/:]+\/[^/]+\/./.test(target); // else "<collection>/<module>" of a lookup, a resource, or a name without an answer
const edgeId = ({ file, scope, reason }) => file + " open:" + scope + " (" + reason + ")";

// One entry for each observed pair of a call site and a target, a file or a module.
function observedCalls(tests) {
    const calls = tests.flatMap(({ edges }) =>
        edges.filter(({ target }) => target.includes("/")).flatMap(({ kind, target, sites }) => sites.map((site) => ({ kind, target, site }))),
    );
    return [...new Map(calls.map((call) => [[call.kind, call.target, call.site].join("\0"), call])).values()];
}

// What the observation says about one open edge { file, scope, reason, line }. Only a target in the scope of the edge counts: a
// line can hold a second call, whose target is no answer of this edge.
//   at-site       a call from this line reached these targets
//   ambiguous     a call from another line of this file reached these targets
//   elsewhere     only other files were observed to reach a target in the scope
//   not-observed  no observed call has a target in the scope
function observe(edge, calls, inScope) {
    const within = calls.filter(({ target }) => inScope(edge.scope, target));
    const here = within.filter(({ site }) => site.slice(0, site.lastIndexOf(":")) === edge.file);
    const atSite = here.filter(({ site }) => site === edge.file + ":" + edge.line);
    const label = atSite.length > 0 ? "at-site" : here.length > 0 ? "ambiguous" : within.length > 0 ? "elsewhere" : "not-observed";
    const targets = atSite.length > 0 ? atSite : here;
    return { label, targets: [...new Set(targets.map(({ target }) => target))].sort(codePointCompare) };
}

// One static result in numbers. `tests`: how many tests would run, so a `full` one counts all that are registered; null is unknown.
function sizeOf({ seed, impact }) {
    if (impact?.schema !== IMPACT_SCHEMA || !Array.isArray(impact.selected) || !Array.isArray(impact.fallbacks)) return { seed, mode: "unknown", tests: null };
    const reasonCodes = {};
    for (const { reasonCode } of impact.selected) reasonCodes[reasonCode] = (reasonCodes[reasonCode] ?? 0) + 1;
    const tests = impact.mode === "full" ? (impact.summary?.totalRegistered ?? null) : impact.selected.length;
    const fallbacks = impact.fallbacks.map(({ code, reason }) => ({ code, reason }));
    return { seed, mode: impact.mode, selected: impact.selected.length, tests, reasonCodes, fallbacks, uncertainties: staticUncertainties(impact) };
}

// What made the static selections large: each open edge on a path, each selection by an open dependency whose path names no edge,
// and each fallback.
function expansionsOf(impacts, sizes, edges) {
    const causes = new Map();
    const use = (cause, edge, seed, tests) => {
        const entry = causes.get(cause + "\0" + edge) ?? { cause, edge, tests: new Set(), seeds: new Set(), all: 0 };
        causes.set(cause + "\0" + edge, entry);
        entry.seeds.add(seed);
        if (Array.isArray(tests)) for (const test of tests) entry.tests.add(test);
        else entry.all = Math.max(entry.all, tests ?? 0);
    };
    impacts.forEach(({ seed, impact }, i) => {
        if (sizes[i].mode === "unknown") return;
        for (const { code } of impact.fallbacks) use("fallback", code, seed, sizes[i].tests);
        for (const { thread, key, reasonCode, path: steps = [] } of impact.selected) {
            const open = steps.filter(({ edge }) => edge.startsWith("open:")).map(({ node, edge }) => node + " " + edge);
            for (const edge of open) use("open-edge", edge, seed, [thread + "\0" + key]);
            if (open.length === 0 && reasonCode === OPEN_REASON) use("open-dependency", (steps.at(-1)?.node ?? "unknown") + " " + reasonCode, seed, [thread + "\0" + key]);
        }
    });
    return [...causes.values()]
        .map(({ cause, edge, tests, seeds, all }) => {
            const widened = { cause, edge, tests: Math.max(tests.size, all), seeds: [...seeds].sort(codePointCompare) };
            if (cause === "fallback") return widened;
            const same = (edges ?? []).filter((site) => edgeId(site) === edge);
            const [best] = ["at-site", "ambiguous", "elsewhere", "not-observed"].flatMap((label) => same.filter(({ observed }) => observed.label === label));
            return { ...widened, lines: same.map(({ line }) => line), observed: best?.observed ?? UNKNOWN };
        })
        .sort((x, y) => y.tests - x.tests || codePointCompare(x.edge, y.edge));
}

// The calls that belong to nobody: the tests that they flagged, the one with the most calls first, and the calls, the one whose
// target has the largest static selection first. `tests` of an expansion is null when no impact was computed for the target.
function nobodys(records, unattributed, sizes) {
    const size = new Map(sizes.map(({ seed, mode, tests }) => [seed, { mode, tests }]));
    const byRecord = new Map();
    for (const { code, tests } of unattributed)
        for (const { id, count } of tests) {
            const codes = byRecord.get(id) ?? {};
            byRecord.set(id, codes);
            codes[code] = (codes[code] ?? 0) + count;
        }
    const name = new Map(records.map(({ id, thread, key }) => [id, { thread, key }]));
    const flagged = [...byRecord].map(([record, codes]) => ({ record, ...name.get(record), calls: Object.values(codes).reduce((sum, count) => sum + count, 0), codes }));
    const calls = unattributed.map(({ line: _line, tests, ...call }) => ({
        ...call,
        tests: tests.map(({ id }) => id),
        expansion: size.get(call.target) ?? { mode: "unknown", tests: null },
    }));
    return {
        tests: flagged.sort((a, b) => b.calls - a.calls || codePointCompare(a.record, b.record)),
        calls: calls.sort((a, b) => (b.expansion.tests ?? -1) - (a.expansion.tests ?? -1) || b.count - a.count || codePointCompare(a.target + a.code, b.target + b.code)),
    };
}

// `records`, `unattributed`: those of readObservations(), `impacts`: [{ seed, impact }] with selftest-code-impact/v1 documents,
// `uncertainties`: those of the selftest-diff/v1, `detail`: siteDetail().
export function compareObservations({ records, unattributed, impacts, uncertainties, detail }) {
    const tests = unionObservations(records);
    const calls = observedCalls(tests);
    // A lookup answers the module itself, which an open edge with a computed module name can reach.
    const inScope = (scope, target) => (isFile(target) ? detail.inScope(scope, target) : scope === "module");
    const openEdges = detail.openEdges?.map((edge) => ({ ...edge, cause: "unknown-dispatch-target", observed: observe(edge, calls, inScope) })) ?? null;
    const sizes = impacts.map(sizeOf);
    const expansions = expansionsOf(impacts, sizes, openEdges);
    const noSite = expansions.filter(({ observed }) => observed?.label === "unknown");
    const nobody = nobodys(records, unattributed, sizes);

    const count = (label) => openEdges?.filter(({ observed }) => observed.label === label).length ?? null;
    const unseen =
        detail.hasStaticEdge === null
            ? null
            : calls.filter(({ target, site }) => {
                  const from = site.slice(0, site.lastIndexOf(":"));
                  return isFile(target) && site !== "unknown" && from !== target && !detail.hasStaticEdge(from, target);
              });
    return {
        schema: REPORT_SCHEMA,
        // Only an input of the request can answer these; no code change does.
        missingInputs: uncertainties.filter(({ code }) => MISSING_INPUTS.has(code)).map(({ code, reason }) => ({ cause: "missing-input", code, reason })),
        otherUncertainties: uncertainties.filter(({ code }) => !MISSING_INPUTS.has(code)).map(({ code, reason }) => ({ code, reason })),
        missingCoverage: [
            ...detail.missing,
            ...sizes.filter(({ mode }) => mode === "unknown").map(({ seed }) => ({ detail: "impact", reason: "no " + IMPACT_SCHEMA + " document for " + seed })),
            ...(openEdges === null ? [] : noSite.map(({ edge }) => ({ detail: "open-edge-sites", reason: "no listed open edge is the one on this static path: " + edge }))),
        ],
        impacts: sizes,
        expansions,
        unattributed: nobody,
        openEdges,
        // An open edge that widened a selection: its source must state which targets it can reach. The observed targets are an
        // example for that contract, not its content: another run can reach other ones.
        needsContract: expansions
            .filter(({ cause }) => cause !== "fallback")
            .map(({ edge, lines, tests: widened, observed }) => ({ edge, lines, tests: widened, label: observed.label, observedTargets: observed.targets })),
        observedWithoutStatic: unseen?.sort((a, b) => codePointCompare(a.site + "\0" + a.target, b.site + "\0" + b.target)) ?? null,
        summary: {
            tests: tests.length,
            calls: calls.length,
            openEdges: openEdges?.length ?? null,
            atSite: count("at-site"),
            ambiguous: count("ambiguous"),
            elsewhere: count("elsewhere"),
            notObserved: count("not-observed"),
            observedWithoutStatic: unseen?.length ?? null,
            unattributedCalls: unattributed.reduce((sum, { count: times }) => sum + times, 0),
            unattributedTests: nobody.tests.length,
            unattributedUnknownTargets: unattributed.filter(({ target }) => target === "unknown").reduce((sum, { count: times }) => sum + times, 0),
        },
    };
}
