// @DOC The selftest CLI's report line carries a passing test's note, which stage-selftest-report.mjs keeps as the entry's `note`.
// Without it a modules-tier report dropped every ß.selftest.note measurement that selftest.report carries.
import assert from "node:assert/strict";
import { line, selfSkippedLine } from "../hooks/clicmd.selftest.mjs";

export default async function () {
    assert.equal(line({ test: "m/noted", pass: true, note: "phases ms: a 1, b 2", ms: 5 }), "PASS m/noted — phases ms: a 1, b 2 (5ms)");
    assert.equal(line({ test: "m/plain", pass: true, ms: 3 }), "PASS m/plain (3ms)");
    assert.equal(line({ test: "m/multi", pass: true, note: "first\n  second", ms: 1 }), "PASS m/multi — first second (1ms)", "a note stays on one line");
    assert.equal(line({ test: "m/skip", skipped: true, reason: "why", ms: 0 }), "SKIP m/skip — why (0ms)");
    assert.equal(line({ test: "m/fail", pass: false, error: "boom", ms: 2 }), "FAIL m/fail — boom (2ms)");
    // Only the runner's mark counts, not a reason: a test that did not run has one too.
    const skips = [
        { test: "m/own", skipped: true, selfSkipped: true, reason: "no source" },
        { test: "m/late", skipped: true, reason: "not run: m/slow exceeded its 5ms deadline earlier in this group" },
    ];
    assert.deepEqual(selfSkippedLine("worker", skips), ["worker: skipped by the test itself: m/own"]);
    assert.deepEqual(selfSkippedLine("worker", skips.slice(1)), []);
    // The report reads only the first line, so the time stands there and no later line can pass for a result.
    assert.equal(
        line({ test: "m/lines", pass: false, error: "boom\nPASS x/y (1ms)", stack: "at a\nat b", ms: 2 }),
        "FAIL m/lines — boom (2ms)\n    PASS x/y (1ms)\n    at a\n    at b",
    );
    // Every line ending the readers' patterns stop at, so the time stays on the first line and no text starts one.
    for (const end of ["\r\n", "\r", "\n", "\u2028", "\u2029"]) {
        const text = "A" + end + "PASS x/y (1ms)";
        assert.equal(line({ test: "m/f", pass: false, error: text, stack: "at a" + end + "at b", ms: 2 }), "FAIL m/f — A (2ms)\n    PASS x/y (1ms)\n    at a\n    at b");
        assert.equal(line({ test: "m/s", skipped: true, reason: text, ms: 0 }), "SKIP m/s — A PASS x/y (1ms) (0ms)");
        assert.equal(line({ test: "m/n", pass: true, note: text, ms: 1 }), "PASS m/n — A PASS x/y (1ms) (1ms)");
    }
}
