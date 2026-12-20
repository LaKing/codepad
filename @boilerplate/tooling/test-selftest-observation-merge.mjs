#!/usr/bin/env node
// @DOC Offline test of the additive merge of observed dependencies with a static selftest-code-impact/v1 result: added tests, uncertainties, and each field of the static document that must not get lost.
import assert from "node:assert/strict";
import { IMPACT_SCHEMA } from "./selftest-impact.mjs";
import { mergeObservedImpact } from "./selftest-observation.mjs";

const record = (id, key, more = {}) => ({ id: "r/" + id, thread: "worker", key, status: "complete", edges: [], resources: [], gaps: [], taints: [], ...more });
const edge = (target, sites = ["unknown"]) => ({ kind: "run", target, count: 1, sites });

const INVENTORY = {
    threads: {
        worker: {
            tests: Object.fromEntries(
                ["m/a", "m/b", "n/c", "n/d", "n/e"].map((key) => [key, { module: key[0], source: "x-modules/" + key[0] + "/selftest@worker/" + key[2] + ".mjs" }]),
            ),
        },
    },
};
const staticEntry = {
    thread: "worker",
    key: "m/b",
    module: "m",
    source: "x-modules/m/selftest@worker/b.mjs",
    reasonCode: "open-dynamic-dependency",
    reason: "static",
    path: [
        { node: "x-modules/p/run/changed.mjs", edge: "modified" },
        { node: "x-modules/q/run/open.mjs", edge: "open:hooks (computed hook name)" },
    ],
};
const impact = (more = {}) => ({ schema: IMPACT_SCHEMA, analyzerVersion: "v", mode: "bounded", fallbacks: [], selected: [staticEntry], ...more });
const CHANGES = [
    { kind: "modified", path: "x-modules/p/run/changed.mjs", oldPath: "x-modules/p/run/changed.mjs" },
    { kind: "modified", path: "x-modules/p/module.md", oldPath: "x-modules/p/module.md" },
];

function merge() {
    const partial = { status: "partial", gaps: [{ code: "shared-process", count: 1 }] };
    const records = [
        record(1, "m/a", { edges: [edge("x-modules/p/run/changed.mjs")], ...partial }),
        record(2, "n/c", { edges: [edge("x-modules/q/run/open.mjs")], status: "tainted", taints: [{ code: "late-work", count: 1 }] }),
        record(3, "n/d", { edges: [edge("x-modules/z/run/far.mjs")], ...partial }),
    ];
    const before = JSON.stringify(impact());
    const given = impact();
    const merged = mergeObservedImpact({ impact: given, observations: records, changes: CHANGES, inventory: INVENTORY });
    assert.equal(JSON.stringify(given), before, "the static result is not changed");
    assert.deepEqual(
        merged.selected.find(({ key }) => key === "m/b"),
        staticEntry,
    );
    assert.deepEqual(
        merged.selected.map(({ key, reasonCode }) => [key, reasonCode]),
        [
            ["m/a", "observed-changed-file"],
            ["m/b", "open-dynamic-dependency"],
            ["n/c", "observed-impact-path"],
        ],
        "a tainted record widens too",
    );
    assert.deepEqual(
        merged.uncertainties.map(({ code, key }) => [key, code]),
        [
            ["n/d", "partial-observation"],
            ["n/e", "missing-observation"],
        ],
    );
    assert.deepEqual([merged.mode, merged.authorizesReuse, merged.summary.staticCount, merged.summary.observedCount], ["bounded", false, 1, 2]);

    // A module whose code changed, through the call site only; a complete record without a meeting stays an uncertainty.
    const [viaSite, closed] = [record(1, "n/d", { edges: [edge("x-modules/z/run/far.mjs", ["x-modules/p/fun/near.mjs:3"])] }), record(2, "n/e")];
    const more = mergeObservedImpact({ impact: impact({ mode: "empty", selected: [] }), observations: [viaSite, closed], changes: CHANGES, inventory: INVENTORY });
    assert.deepEqual([more.mode, more.selected.map(({ key, reasonCode }) => [key, reasonCode])], ["bounded", [["n/d", "observed-changed-module"]]]);
    assert.equal(more.uncertainties.find(({ key }) => key === "n/e").code, "observed-closure-unknown");

    // No observation, or one that was cut, changes nothing but the uncertainties. A full or unknown static result stays full.
    const none = mergeObservedImpact({ impact: impact(), observations: [], changes: CHANGES, inventory: INVENTORY });
    assert.deepEqual([none.selected, none.mode, none.uncertainties.length], [[staticEntry], "bounded", 4]);
    const fallbacks = [{ code: "absent-baseline", reason: "r", path: [] }];
    const full = mergeObservedImpact({ impact: impact({ mode: "full", fallbacks }), observations: records, changes: CHANGES, inventory: INVENTORY });
    assert.deepEqual([full.mode, full.fallbacks], ["full", fallbacks]);
    for (const unknown of [null, { ...impact(), schema: "selftest-code-impact/v2" }, impact({ mode: "narrow" })]) {
        const answer = mergeObservedImpact({ impact: unknown, observations: records, changes: CHANGES, inventory: INVENTORY });
        assert.deepEqual([answer.mode, answer.fallbacks[0].code, answer.staticSchema], ["full", "unknown-impact-schema", null]);
    }
}

const merged = (document, observations = []) => mergeObservedImpact({ impact: document, observations, changes: CHANGES, inventory: INVENTORY });

// Whatever the static document holds is in the result: changed only where the contract says so, and a field of a later version too.
function staticDocument() {
    const uncertainties = [
        { code: "z-open", scope: "full", reason: "open", extra: { kept: [1] } },
        { code: "a-open", reason: "the order of the analyzer" },
    ];
    const later = { ...staticEntry, note: "unknown field of an entry" };
    const given = impact({
        fallbacks: [{ code: "c", reason: "r", path: [], note: "unknown field of a fallback" }],
        mode: "full",
        selected: [later],
        uncertainties,
        summary: { totalRegistered: 900, selectedCount: 1, fallbackCount: 1, skipped: 7 },
        laterField: { coverage: ["p"] },
    });
    const before = structuredClone(given);
    const answer = merged(given);
    assert.deepEqual(given, before);
    assert.deepEqual([answer.selected, answer.fallbacks], [before.selected, before.fallbacks]);
    assert.deepEqual(answer.uncertainties.slice(0, 2), uncertainties);
    assert.deepEqual(
        answer.uncertainties.slice(2).map(({ code, key }) => [key, code]),
        ["m/a", "n/c", "n/d", "n/e"].map((key) => [key, "missing-observation"]),
    );
    assert.equal(answer.summary.uncertaintyCount, 6);
    const { selected, fallbacks, ...rest } = before;
    assert.ok(selected && fallbacks);
    assert.deepEqual(answer.staticResult, rest, "also the static mode and numbers, which the result has in a wider form");
    // The result is written as JSON, and nothing of the above is lost there.
    assert.deepEqual(JSON.parse(JSON.stringify(answer)), answer);

    const none = merged(impact());
    assert.deepEqual([none.mode, none.fallbacks, none.uncertainties.length, Object.hasOwn(none.staticResult, "uncertainties")], ["bounded", [], 4, false]);
    assert.deepEqual([merged(impact({ uncertainties: [] })).mode, merged(impact({ uncertainties: [] })).uncertainties.length], ["bounded", 4]);
    assert.equal(merged(impact({ mode: "empty", selected: [] }), [record(1, "m/a", { edges: [edge("x-modules/p/run/changed.mjs")] })]).staticResult.mode, "empty");
}

// What cannot be read is a full result with its reason, beside the entries that can.
function malformedUncertainties() {
    const good = { code: "open", reason: "r" };
    for (const [uncertainties, kept] of [
        [null, []],
        ["", []],
        ["open", []],
        [0, []],
        [false, []],
        [{}, []],
        [{ length: 0 }, []],
        [{ 0: good, length: 1 }, []],
        [[null], []],
        [["open"], []],
        [[[]], []],
        [[{ reason: "no code" }], []],
        [[{ code: "" }], []],
        [
            [good, { code: 7 }, good],
            [good, good],
        ],
    ]) {
        const label = JSON.stringify(uncertainties);
        const answer = merged(impact({ mode: "empty", selected: [], uncertainties }));
        assert.deepEqual([answer.mode, answer.fallbacks.map(({ code }) => code)], ["full", ["malformed-static-uncertainties"]], label);
        const own = answer.uncertainties.filter(({ key }) => key === undefined);
        assert.deepEqual([own.slice(0, -1), own.at(-1).code, own.at(-1).scope], [kept, "malformed-static-uncertainties", "full"], label);
        assert.deepEqual([answer.staticResult.uncertainties, answer.summary.uncertaintyCount], [uncertainties, kept.length + 6], label);
    }
}

for (const part of [merge, staticDocument, malformedUncertainties]) part();
console.log("test-selftest-observation-merge OK");
