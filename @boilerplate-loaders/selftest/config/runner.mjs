// @DOC Selftest runner settings — how many modules' suites a thread runs side by side, one test's deadline, the tester's lanes and whether the tester runs the whole suite at boot (config/selftest-runner.json)
//
// Read by ß.selftest.run at every run as ß.config.selftest.runner.concurrency; a refused or missing
// value falls back to the runner's own default (3). 1 restores strictly sequential execution in
// registration order, the way to tell a concurrency-induced failure from a real one. The default is
// conservative because the boot tester's run overlaps live traffic and the browser check on a
// CPU-throttled container; an operator with more headroom raises it for this instance only.
//
// `boot` is read once per boot by tester@dev (include/bootRun.mjs) and by the offline stub's boot hold
// (include/stubLease.mjs). Only an explicit false turns the boot run off: an existing file without
// the key, and a refused file (the whole value is then undefined), keep it on.

export default function () {
    return {
        file: "selftest-runner.json",
        defaults: {
            concurrency: 3,
            // tester@dev: 2 runs every thread's isolated tests side by side, then every thread's other
            // tests one thread at a time; 1 asks the threads one after another, as before.
            lanes: 2,
            // tester@dev: false skips the whole-suite run after boot; the tester exits clean and the
            // selftest CLI is free at once (a fast-restarting stage instance).
            boot: true,
            // ß.selftest.run: one test's deadline. Keep it below the tester's smallest per-thread budget (300 s,
            // tester@dev module@tester.mjs) so a stuck test is its own FAIL, not an overrun of the whole call.
            testDeadlineMs: 180000,
        },
        validate: (value) =>
            Number.isInteger(value?.concurrency) &&
            value.concurrency >= 1 &&
            value.concurrency <= 16 &&
            (value.lanes === undefined || value.lanes === 1 || value.lanes === 2) &&
            (value.boot === undefined || typeof value.boot === "boolean") &&
            // Release verification runs service suites via CLI after the tester's private suite has exited.
            (value.testerOnly === undefined || (value.boot === false && value.testerOnly === true)) &&
            (value.testDeadlineMs === undefined || (Number.isInteger(value.testDeadlineMs) && value.testDeadlineMs >= 1000 && value.testDeadlineMs <= 3600000)),
    };
}
