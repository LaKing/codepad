#!/usr/bin/env node
// @DOC Offline test of the static-against-runtime report of a selftest observation: public impact results with and without site detail, causes, calls of nobody, and today's analysis.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { IMPACT_SCHEMA } from "./selftest-impact.mjs";
import { compareObservations } from "./selftest-observation-compare.mjs";
import { siteDetail } from "./selftest-observation-report.mjs";
import { OBSERVATION_SCHEMA, UNOBSERVED } from "./selftest-observation.mjs";
import { FILES } from "./test-selftest-observation-fixture.mjs";
import { writeFiles } from "./test-selftest-runner-fixture.mjs";

const call = (target, site) => ({ kind: "hook", target, name: "h", count: 1, sites: [site] });
const record = (id, key, edges, codes = {}) => ({ id, thread: "worker", key, status: "partial", edges, resources: [], gaps: [], taints: [], ...codes });

// The static side in both forms: today's graph, which lists its open edges, and the public impact document alone.
const HOOKS = { scope: "hooks", reason: "computed hook" };
const GRAPH = {
    openEdges: [
        { file: "x-modules/q/run/open.mjs", line: 3, ...HOOKS },
        { file: "x-modules/q/run/near.mjs", line: 9, ...HOOKS },
        { file: "x-modules/q/run/idle.mjs", line: 1, ...HOOKS },
        { file: "x-modules/q/run/never.mjs", line: 1, scope: "wired:run/x", reason: "computed name" },
        { file: "x-modules/q/run/lookup.mjs", line: 5, scope: "module", reason: "computed module name" },
    ],
    inv: { index: { assigners: new Map() } },
    reverse: new Map([["x-modules/z/hooks/h.z.mjs", [{ from: "x-modules/q/run/near.mjs", kind: "hook:h" }]]]),
};
const OPEN = "x-modules/q/run/open.mjs open:hooks (computed hook)";
const [SEED, LARGE] = ["x-modules/p/hooks/h.p.mjs", "x-modules/large/run/l.mjs"];
const entry = (key, reasonCode, path) => ({ thread: "worker", key, reasonCode, path });
const impact = (more = {}) => ({ schema: IMPACT_SCHEMA, mode: "bounded", fallbacks: [], selected: [], summary: { totalRegistered: 900 }, ...more });
const openPath = [
    { node: SEED, edge: "modified" },
    { node: "x-modules/q/run/open.mjs", edge: "open:hooks (computed hook)" },
];
const INPUT = {
    records: [
        record("r/1", "m/a", [
            call(SEED, "x-modules/q/run/open.mjs:3"),
            call("x-modules/out/run/of-scope.mjs", "x-modules/q/run/open.mjs:3"), // a second call on the line of the open edge
            call("x-modules/z/hooks/h.z.mjs", "x-modules/q/run/near.mjs:4"),
            call("x-modules/found", "x-modules/q/run/lookup.mjs:5"),
        ]),
        record("r/2", "m/b", []),
    ],
    unattributed: [
        { line: "unattributed", code: "unattributed-calls", kind: "run", target: "unknown", count: 50, sites: ["unknown"], thread: "worker", tests: [{ id: "r/1", count: 50 }] },
        { line: "unattributed", code: "foreign-listener", kind: "run", target: SEED, count: 9, sites: ["unknown"], thread: "worker", tests: [{ id: "r/2", count: 9 }] },
        {
            line: "unattributed",
            code: "late-work",
            kind: "run",
            target: LARGE,
            count: 1,
            sites: ["x-modules/q/run/open.mjs:8"],
            thread: "worker",
            tests: [{ id: "r/2", count: 1 }],
        },
    ],
    impacts: [
        { seed: SEED, impact: impact({ selected: ["m/a", "m/b"].map((key) => entry(key, "open-dynamic-dependency", openPath)) }) },
        { seed: LARGE, impact: impact({ mode: "full", fallbacks: [{ code: "graph-scan-failure", reason: "r", path: [] }], uncertainties: [{ code: "u", reason: "open" }] }) },
    ],
    uncertainties: ["absent-baseline", "unknown-prior-config", "unmapped-change"].map((code) => ({ code, scope: "full", reason: "r" })),
};
const compare = (graph, more = {}) => compareObservations({ ...INPUT, detail: siteDetail(graph), ...more });

function siteDetails() {
    const answer = compare(GRAPH);
    assert.deepEqual(
        answer.openEdges.map(({ observed, cause }) => [observed.label, observed.targets, cause]),
        [
            ["at-site", [SEED], "unknown-dispatch-target"], // without the target out of its scope
            ["ambiguous", ["x-modules/z/hooks/h.z.mjs"], "unknown-dispatch-target"],
            ["elsewhere", [], "unknown-dispatch-target"],
            ["not-observed", [], "unknown-dispatch-target"],
            ["at-site", ["x-modules/found"], "unknown-dispatch-target"],
        ],
    );
    assert.deepEqual(answer.needsContract, [{ edge: OPEN, lines: [3], tests: 2, label: "at-site", observedTargets: [SEED] }]);
    assert.deepEqual(answer.missingCoverage, []);
    assert.deepEqual(
        answer.observedWithoutStatic.map(({ target }) => target),
        ["x-modules/out/run/of-scope.mjs", SEED],
    );
    // A line whose only target is out of the scope says nothing about the edge.
    const [only] = compare(GRAPH, { records: [record("r/1", "m/a", [call("x-modules/out/run/of-scope.mjs", "x-modules/q/run/open.mjs:3")])], unattributed: [] }).openEdges;
    assert.deepEqual(only.observed, { label: "not-observed", targets: [] });
    // No rule looks at a name: other names give the same labels.
    const renamed = (value) => JSON.parse(JSON.stringify(value).replaceAll("x-modules/q", "y-modules/other"));
    const reverse = new Map(renamed([...GRAPH.reverse]));
    assert.deepEqual(compareObservations({ ...renamed(INPUT), detail: siteDetail({ ...GRAPH, openEdges: renamed(GRAPH.openEdges), reverse }) }), renamed(answer));
}

// The result stands on the public document. What only the graph knows is missing coverage, never an empty list.
function publicSchema() {
    const whole = compare(GRAPH);
    const { openEdges, reverse, ...published } = GRAPH;
    assert.ok(openEdges && reverse);
    for (const [name, graph, missing] of [
        ["no site detail", published, ["open-edge-sites", "static-edges"]],
        ["no graph", undefined, ["open-edge-sites", "static-edges"]],
        ["an empty list", { ...GRAPH, openEdges: [] }, ["open-edge-sites"]],
        ["another form", { ...GRAPH, openEdges: [{ file: "x-modules/q/run/open.mjs", target: "?" }] }, ["open-edge-sites"]],
        ["no index", { ...GRAPH, inv: {} }, ["open-edge-sites"]],
        ["no reverse edges", { ...GRAPH, reverse: undefined }, ["static-edges"]],
        ["empty reverse edges", { ...GRAPH, reverse: new Map() }, ["static-edges"]],
        ["sets of reverse edges", { ...GRAPH, reverse: new Map([[SEED, new Set([{ from: "x-modules/q/run/near.mjs" }])]]) }, ["static-edges"]],
        ["reverse edges as text", { ...GRAPH, reverse: new Map([...GRAPH.reverse, [SEED, ["x-modules/q/run/near.mjs"]]]) }, ["static-edges"]],
    ]) {
        const answer = compare(graph);
        const codes = answer.missingCoverage.map(({ detail }) => detail);
        assert.deepEqual(codes, missing, name);
        assert.deepEqual([answer.impacts, answer.unattributed], [whole.impacts, whole.unattributed], name);
        assert.deepEqual(
            answer.expansions.map(({ cause, edge, tests }) => [cause, edge, tests]),
            whole.expansions.map(({ cause, edge, tests }) => [cause, edge, tests]),
            name,
        );
        if (missing.includes("static-edges")) assert.deepEqual([answer.observedWithoutStatic, answer.summary.observedWithoutStatic], [null, null], name);
        if (!missing.includes("open-edge-sites")) continue;
        assert.deepEqual([answer.openEdges, answer.summary.openEdges, answer.summary.notObserved], [null, null, null], name);
        assert.deepEqual(answer.needsContract, [{ edge: OPEN, lines: [], tests: 2, label: "unknown", observedTargets: [] }], name);
    }
    // A path through an open edge that the list does not have, one that names no edge, and a document of another schema.
    const other = { ...GRAPH, openEdges: GRAPH.openEdges.slice(1) };
    assert.deepEqual([compare(other).missingCoverage.length, compare(other).needsContract[0].label], [1, "unknown"]);
    const unnamed = [{ seed: SEED, impact: impact({ selected: [entry("m/a", "open-dynamic-dependency", [{ node: SEED, edge: "modified" }])] }) }];
    assert.deepEqual(
        compare(GRAPH, { impacts: unnamed }).expansions.map(({ cause, tests, observed }) => [cause, tests, observed.label]),
        [["open-dependency", 1, "unknown"]],
    );
    for (const unknown of [null, impact({ schema: "selftest-code-impact/v2" }), { ...impact(), selected: undefined }]) {
        const answer = compare(GRAPH, { impacts: [{ seed: SEED, impact: unknown }] });
        assert.deepEqual([answer.impacts, answer.missingCoverage.map(({ detail }) => detail)], [[{ seed: SEED, mode: "unknown", tests: null }], ["impact"]]);
        assert.equal(answer.unattributed.calls.find(({ target }) => target === SEED).expansion.tests, null);
    }
}

// Uncertainties that are no list of entries with a code must not look like none.
function malformedImpact() {
    for (const uncertainties of [null, "open", {}, [{ reason: "no code" }]]) {
        const [size] = compare(GRAPH, { impacts: [{ seed: SEED, impact: impact({ uncertainties }) }] }).impacts;
        assert.equal(size.uncertainties[0]?.code, "malformed-static-uncertainties");
    }
}

function causes() {
    const { impacts, expansions, unattributed, missingInputs, otherUncertainties, summary } = compare(GRAPH);
    assert.deepEqual(
        impacts.map(({ mode, selected, tests, reasonCodes, fallbacks, uncertainties }) => [mode, selected, tests, reasonCodes, fallbacks.length, uncertainties.length]),
        [
            ["bounded", 2, 2, { "open-dynamic-dependency": 2 }, 0, 0],
            ["full", 0, 900, {}, 1, 1],
        ],
    );
    assert.deepEqual(
        expansions.map(({ cause, edge, tests }) => [cause, edge, tests]),
        [
            ["fallback", "graph-scan-failure", 900],
            ["open-edge", OPEN, 2],
        ],
    );
    // The calls of nobody: by the size of the selection that their target causes, an unknown target last, and the tests by calls.
    assert.deepEqual(
        unattributed.calls.map(({ target, count, expansion, tests }) => [target, count, expansion.tests, tests]),
        [
            [LARGE, 1, 900, ["r/2"]],
            [SEED, 9, 2, ["r/2"]],
            ["unknown", 50, null, ["r/1"]],
        ],
    );
    assert.deepEqual(unattributed.tests, [
        { record: "r/1", thread: "worker", key: "m/a", calls: 50, codes: { "unattributed-calls": 50 } },
        { record: "r/2", thread: "worker", key: "m/b", calls: 10, codes: { "foreign-listener": 9, "late-work": 1 } },
    ]);
    assert.deepEqual([summary.unattributedCalls, summary.unattributedTests, summary.unattributedUnknownTargets], [60, 2, 50]);
    assert.deepEqual(
        [missingInputs.map(({ cause, code }) => cause + " " + code), otherUncertainties.map(({ code }) => code)],
        [["missing-input absent-baseline", "missing-input unknown-prior-config"], ["unmapped-change"]],
    );
}

// The real analysis of this revision on a small application, through computeCodeImpact.
function todaysAnalysis() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "selftest-observation-report-"));
    try {
        // Line 2 runs a hook whose name is an argument: an open edge of the graph.
        const opener = "x-modules/o/run/open.mjs";
        const empty = "export default async function () {\n    return {};\n}\n";
        writeFiles(root, {
            ...FILES,
            "x-modules/o/module.mjs": empty,
            "x-modules/o/selftest@worker/c.mjs": empty,
            [opener]: "export default async function (name) {\n    return await ß.hooks[name]();\n}\n",
        });
        const stream = path.join(root, "observation.jsonl");
        const run = { schema: OBSERVATION_SCHEMA, line: "run", id: "r", application: "AppOne", thread: "worker", attempt: { process: "p", run: 1 } };
        const load = { kind: "run", target: "x-modules/m/run/load.mjs", count: 1, sites: ["x-modules/m/selftest@worker/a.mjs:2"] };
        const dispatch = { kind: "hook", name: "ping", target: "x-modules/m/hooks/ping.m.mjs", count: 1, sites: [opener + ":2"] };
        const { thread: _thread, ...test } = record("r/1", "m/a", [dispatch, load], { gaps: [{ code: "unattributed-calls", count: 1 }] });
        const lines = [
            run,
            { line: "observation", source: null, fixtures: [], reads: [], writes: [], unobserved: UNOBSERVED, ...test },
            { line: "unattributed", code: "unattributed-calls", kind: "run", target: "x-modules/m/run/one.mjs", count: 1, sites: ["unknown"], tests: [{ id: "r/1", count: 1 }] },
            { line: "end", id: "r", records: 1, unattributed: 1 },
        ];
        fs.writeFileSync(stream, lines.map((line) => JSON.stringify(line) + "\n").join(""));
        const tool = fileURLToPath(new URL("selftest-observation-report.mjs", import.meta.url));
        const { status, stdout, stderr } = spawnSync(process.execPath, [tool, "--observation=" + stream, "--root=" + root], { encoding: "utf8" });
        assert.equal(status, 0, stderr);
        const answer = JSON.parse(stdout);
        assert.deepEqual(answer.stream, { final: true, reason: null });
        assert.deepEqual(
            answer.impacts.map(({ seed, tests }) => [seed, tests > 0]),
            [
                [dispatch.target, true],
                [load.target, true],
                ["x-modules/m/run/one.mjs", true],
            ],
            "a target that only a call of nobody reached has its impact too",
        );
        assert.ok(answer.unattributed.calls[0].expansion.tests > 0);
        // The detail of single places is optional: an analyzer that no longer gives a part of it has that part as missing coverage.
        const missing = [];
        if (answer.openEdges === null) missing.push("open-edge-sites");
        if (answer.observedWithoutStatic === null) missing.push("static-edges");
        assert.deepEqual(
            answer.missingCoverage.map(({ detail }) => detail),
            missing,
        );
        assert.ok(answer.needsContract.length > 0, "the public paths name the open edge also without its line");
        if (answer.openEdges === null) return;
        const edge = answer.openEdges.find(({ file }) => file === opener);
        assert.deepEqual([edge.line, edge.observed], [2, { label: "at-site", targets: [dispatch.target] }]);
        assert.ok(answer.needsContract.some(({ lines, observedTargets }) => lines.includes(2) && observedTargets.includes(dispatch.target)));
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
}

for (const part of [siteDetails, publicSchema, malformedImpact, causes, todaysAnalysis]) await part();
console.log("test-selftest-observation-report OK");
