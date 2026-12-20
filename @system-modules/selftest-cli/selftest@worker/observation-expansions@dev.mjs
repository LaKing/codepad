// @DOC Static against runtime, 1 of 3: what collections/definition-indexes-roundtrip really calls, and the largest static expansions of those files (AC13).
/* global ß */
import assert from "node:assert/strict";
import { brief, coverageOf, frequencies, noteOf, nobodys, observed, observedOutside, reportOf } from "../harness/observed-run.mjs";

export const serial = "it changes the listener methods of this thread while its observation is open";

const KEY = "collections/definition-indexes-roundtrip";

export default async function observationExpansions() {
    const outside = observedOutside();
    if (outside !== null) return outside;
    const test = ß.selftest.tests.get(KEY);
    if (test === undefined) return ß.selftest.skip(KEY + " is not registered on this thread");

    const { text, records } = await observed([test]);
    const [record] = records;
    assert.equal(record.key, KEY);
    assert.match(record.source, /\/collections\/selftest@worker\/definition-indexes-roundtrip\.mjs$/);
    const called = record.edges.filter(({ target }) => /\/run\//.test(target));
    assert.ok(called.length > 0 && record.edges.some(({ kind }) => kind === "ingress"), "no call of a run procedure or no module lookup was recorded");
    assert.ok(record.reads.length > 0 && record.writes.length > 0, "no read or no write was recorded");

    const report = await reportOf(text);
    const { impacts, expansions } = report;
    assert.ok(impacts.length > 0, "no observed file is in the static graph");
    assert.ok(
        impacts.every(({ mode }) => mode !== "unknown"),
        "the analysis gave no public impact document",
    );
    const top = expansions
        .slice(0, 2)
        .map(({ cause, edge, tests, observed }) => tests + " tests via " + (observed ? brief(edge) + " [" + observed.label + "]" : cause + " " + brief(edge)));
    const widest = impacts.toSorted((a, b) => b.tests - a.tests)[0];
    return noteOf([
        frequencies(records),
        record.edges.length + " edges, " + record.status,
        coverageOf(report),
        nobodys(report),
        ...top.slice(0, 1),
        "widest seed " + brief(widest.seed) + " → " + widest.tests + " tests",
        ...top.slice(1),
    ]);
}
