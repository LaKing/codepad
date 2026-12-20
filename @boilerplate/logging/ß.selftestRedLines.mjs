// @DOC `ß.selftestRedLines` — the red lines a running selftest let reach the operational log, kept per test key so selftest.report can name them.
//
// Attribution only: nothing here decides a verdict or holds a line back, and `verify.sh`'s scan_log remains
// the gate. The runner deliberately does not fail a test for these lines: an application's test may still
// emit one, and a framework change must not turn that into a failure the application has not had a chance
// to declare. Declaring is ß.selftest.captureErrors, whose reports return before a sink gets here.
//
// Writers are ß.determinator and makeLogger, after their capture branch and with the text already redacted;
// the reader is the runner (ß.selftest.mjs). The key is the one ß.selftestRoute renders, so a key over its
// length cap still matches. Per process: a red line another thread writes for a test over RPC is recorded
// there and never reaches this test's entry, although the scan still sees it. A line that arrives after its
// test ended waits for the next run's take, hence the bounds.
const MAX_LINES_PER_TEST = 20;
const MAX_LINE_LENGTH = 200;

const lines = new Map();

function record(key, text) {
    const recorded = lines.get(key) ?? [];
    if (recorded.length >= MAX_LINES_PER_TEST) return;
    recorded.push(String(text).slice(0, MAX_LINE_LENGTH));
    lines.set(key, recorded);
}

function peek(key) {
    return [...(lines.get(key) ?? [])];
}

function take(key) {
    const recorded = peek(key);
    lines.delete(key);
    return recorded;
}

export default function () {
    return { record, peek, take };
}
