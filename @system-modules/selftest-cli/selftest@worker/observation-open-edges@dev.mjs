// @DOC Static against runtime, 2 of 3: the fixtures that database/query-filters tracks and reads, which static edges stay open and why, and missing inputs kept apart from unknown dispatch targets (AC3, AC13).
/* global ß */
import assert from "node:assert/strict";
import { brief, coverageOf, frequencies, noteOf, observed, observedOutside, reportOf } from "../harness/observed-run.mjs";

export const serial = "it changes the listener methods of this thread while its observation is open";

const KEY = "database/query-filters";

export default async function observationOpenEdges() {
    const outside = observedOutside();
    if (outside !== null) return outside;
    const test = ß.selftest.tests.get(KEY);
    if (test === undefined) return ß.selftest.skip(KEY + " is not registered on this thread");

    const { text, records } = await observed([test]);
    const [record] = records;
    assert.equal(record.fixtures.length, 8, "each of the 8 rows that the test tracks is a fixture");
    for (const { id, origin, version, content } of record.fixtures) {
        assert.match(id, /^tracked:tester\/fixtures(_points)?#\d+$/);
        assert.equal(origin.test, KEY);
        assert.match(version.sourceSha256, /^[0-9a-f]{64}$/);
        assert.match(version.format, /^sha256:/);
        assert.equal(content, "unversioned");
    }
    assert.ok(!record.taints.some(({ code }) => /^fixture/.test(code)), "the test verified the removal of its fixtures");
    assert.ok(!/needle|#qf\d|st-query-filters/.test(text), "the stream holds a value of the rows or of a filter");

    const report = await reportOf(text);
    const { missingInputs, summary, needsContract } = report;
    // Without site detail the report must say so, and then the note names no number of open edges.
    const openEdges = report.openEdges ?? [];
    if (report.openEdges === null) assert.ok(report.missingCoverage.some(({ detail }) => detail === "open-edge-sites"));
    else assert.ok(openEdges.length > 0 && openEdges.every(({ cause, reason }) => cause === "unknown-dispatch-target" && reason), "an open edge has no reason");
    assert.deepEqual(
        missingInputs.map(({ code, cause }) => [code, cause]),
        [["absent-baseline", "missing-input"]],
        "this report was made without a baseline",
    );
    const reasons = Object.entries(Object.groupBy(openEdges, ({ reason }) => reason)).sort(([, a], [, b]) => b.length - a.length);
    const { atSite, ambiguous, elsewhere, notObserved } = summary;
    const [first] = needsContract;
    return noteOf([
        frequencies(records),
        report.openEdges === null
            ? "open edges unknown"
            : openEdges.length + " open edges: at-site " + atSite + ", ambiguous " + ambiguous + ", elsewhere " + elsewhere + ", not-observed " + notObserved,
        coverageOf(report),
        needsContract.length + " need a contract" + (first === undefined ? "" : ", first " + brief(first.edge) + " [" + first.label + "] → " + first.tests + " tests"),
        "missing-input: " + missingInputs.map(({ code }) => code).join(" "),
        ...reasons.slice(0, 3).map(([reason, list]) => list.length + " × " + reason),
    ]);
}
