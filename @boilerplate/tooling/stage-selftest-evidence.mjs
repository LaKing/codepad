// @DOC Evidence of a whole-suite stage run (stage-module-selftest.sh --all): checks the results against the inventory, prints where the time went, and compares two runs' saved outputs.
//
// Usage: node @boilerplate/tooling/stage-selftest-evidence.mjs compare <output-a> <output-b>
//   Each file is the saved output of one `stage-module-selftest.sh … --all`. Exit codes:
//   0  both runs are complete and have the same tests, per thread, with the same verdicts
//   1  a difference: a test missing or extra in a complete run, a different count, or a different verdict
//   3  no difference among the tests both runs hold, but at least one run is incomplete. NOT equal: repeat the run
//   2  usage
// A difference wins over an incomplete run: what both runs did finish is evidence whatever stopped one of them.
import fs from "node:fs";
import { pathToFileURL } from "node:url";

const RESULT = /^(PASS|FAIL|SKIP) (\S+)(?: — (.*?))?(?: \((\d+)ms\))?\s*$/;
// The driver's and the runner's own entries, `(name)` or `<thread>/(name)`. Each says that tests are missing from the
// run, so none is a verdict. The name decides, never the text: a test's error, note or skip reason can say anything.
const INCOMPLETE = /^\((not-run|not-idle|not-prepared|incomplete|cleanup-unproved|cancelled|suite-busy|phase-run|orphan-quarantine|unreachable|duplicate|unexpected)\)$/;
const isStop = (e) => INCOMPLETE.test(e.thread && e.test.startsWith(e.thread + "/") ? e.test.slice(e.thread.length + 1) : e.test);

// One CLI report line as { state, test, text, ms }, or null.
export function parseResult(line) {
    const m = line.match(RESULT);
    return m && { state: m[1], test: m[2], text: m[3] ?? "", ms: Number(m[4] ?? 0) };
}

// The keys a cancelled request did not start, as its own `(cancelled)` entry names them; no test can have that key. A
// SKIP or FAIL of such a key is no result: reconcile() names it as not run instead.
export function notStarted(results) {
    const entry = results.find((r) => r.test === "(cancelled)");
    return new Set((entry?.text.match(/; not started: (.*)$/)?.[1] ?? "").split(" ").filter((key) => key.includes("/")));
}

// The entries that make a thread's gaps visible: `expected` are the keys of its --list, `results` what its requests
// reported. All missing keys are ONE entry: devpanel reruns failed entries by key, and `--tests <thread>/(not-run)`
// names no test, so that rerun stays red until the whole suite runs again.
export function reconcile(thread, expected, results, cause) {
    const counts = new Map();
    for (const r of results) if (!r.test.startsWith("(")) counts.set(r.test, (counts.get(r.test) ?? 0) + 1);
    const known = new Set(expected);
    const missing = expected.filter((key) => !counts.has(key));
    const twice = [...counts].filter(([, n]) => n > 1).map(([key]) => key);
    const extra = [...counts.keys()].filter((key) => !known.has(key));
    const entry = (name, text) => "FAIL " + thread + "/(" + name + ") — " + text;
    return [
        ...(missing.length ? [entry("not-run", missing.length + " of " + expected.length + " tests did not run: " + cause + ": " + missing.join(" "))] : []),
        ...(twice.length ? [entry("duplicate", "reported more than once: " + twice.join(" "))] : []),
        ...(extra.length ? [entry("unexpected", "reported, but not in this thread's --list: " + extra.join(" "))] : []),
    ];
}

const seconds = (ms) => (ms / 1000).toFixed(1) + " s";

const took = (s) => s.end - s.start;
const longest = (list, of) => list.reduce((a, b) => (a && of(a) >= of(b) ? a : b), undefined);

// The chain of requests the run followed, last one first found: before a request comes the one that freed its lane, or,
// for the first one of a lane, the request that ended last in the phases before (the barrier it waited for).
function criticalPath(spans) {
    const path = [];
    for (let at = longest(spans, (s) => s.end); at; ) {
        path.unshift(at);
        const { phase, lane, start } = at;
        const before = spans.filter((s) => !path.includes(s) && s.end <= start);
        at =
            longest(
                before.filter((s) => s.phase === phase && s.lane === lane),
                (s) => s.end,
            ) ??
            longest(
                before.filter((s) => s.phase !== phase),
                (s) => s.end,
            );
    }
    return path;
}

// The `timing:` lines. `spans`: one { phase, lane, thread, start, end, results } per request, in ms; `setup`: the time
// before the first one. Two figures, not to be mixed: the critical path is what this run followed, with its bound and
// barriers; the lower bound is what the same requests need with no limit on threads side by side inside a phase.
export function timing({ spans, setup, wall, jobs }) {
    const lines = ["timing: setup (probe and test lists) " + seconds(setup)];
    let unlimited = 0;
    for (const phase of ["lead", "middle", "tail"]) {
        const held = spans.filter((s) => s.phase === phase);
        if (!held.length) continue;
        const sum = held.reduce((n, s) => n + took(s), 0);
        const span = Math.max(...held.map((s) => s.end)) - Math.min(...held.map((s) => s.start));
        const bound = phase === "middle" ? 1 : jobs;
        lines.push("timing: phase " + phase + " " + seconds(span) + " wall, " + seconds(sum) + " summed over " + held.length + " requests, at most " + bound + " side by side");
        for (const s of held) {
            const test = longest(s.results, (r) => r.ms);
            lines.push("timing:   " + s.thread + " " + seconds(took(s)) + ", " + s.results.length + " results" + (test ? ", longest " + test.test + " " + seconds(test.ms) : ""));
        }
        unlimited += phase === "middle" ? sum : took(longest(held, took));
    }
    const path = criticalPath(spans);
    const whole = path.at(-1).end - path[0].start;
    const waits = whole - path.reduce((n, s) => n + took(s), 0);
    lines.push(
        "timing: critical path " +
            seconds(whole) +
            ", of it " +
            seconds(waits) +
            " between requests: " +
            path.map((s) => s.phase + " " + s.thread + " " + seconds(took(s))).join(", "),
    );
    lines.push("timing: lower bound with unlimited threads side by side " + seconds(unlimited));
    const tests = spans.flatMap((s) => s.results.map((r) => ({ ...r, thread: s.thread })));
    const slowest = tests.sort((a, b) => b.ms - a.ms).slice(0, 10);
    lines.push("timing: longest tests: " + slowest.map((r) => r.thread + " " + r.test + " " + seconds(r.ms)).join(", "));
    lines.push("timing: selftest wall " + seconds(wall) + "; provisioning, readiness and the browser check are not in these figures");
    return lines;
}

// { tests: Map `<thread> <key>` → sorted verdicts, stops: the entries that make the run incomplete }.
function readRun(file) {
    const lines = fs.readFileSync(file, "utf8").split("\n");
    const at = lines.findLastIndex((l) => /^== .*\/selftest\.report$/.test(l));
    const tests = new Map();
    const stops = [];
    let report = [];
    try {
        report = JSON.parse(lines[at + 1]);
    } catch {
        // an interrupted driver prints no report, or part of one
    }
    if (at < 0 || !report.length) stops.push("no report in " + file);
    for (const e of report) {
        const id = (e.thread ?? "-") + " " + e.test;
        if (isStop(e)) stops.push(id + " — " + (e.error ?? ""));
        else tests.set(id, [...(tests.get(id) ?? []), e.error ? "fail" : e.skipped ? "skip" : "pass"].sort());
    }
    return { tests, stops };
}

export function compare(fileA, fileB) {
    const [a, b] = [readRun(fileA), readRun(fileB)];
    const differences = [];
    const notCompared = [];
    for (const id of new Set([...a.tests.keys(), ...b.tests.keys()])) {
        const [x, y] = [a.tests.get(id), b.tests.get(id)];
        if (x && y ? x.join() === y.join() : false) continue;
        // Absent from an incomplete run says nothing; absent from a complete one is a difference.
        if ((!x && a.stops.length) || (!y && b.stops.length)) notCompared.push(id);
        else differences.push(id + ": " + (x?.join("+") ?? "missing") + " / " + (y?.join("+") ?? "missing"));
    }
    const incomplete = a.stops.length > 0 || b.stops.length > 0;
    const lines = [
        ...differences.map((d) => "different: " + d),
        ...a.stops.map((s) => "first run incomplete: " + s),
        ...b.stops.map((s) => "second run incomplete: " + s),
        ...notCompared.map((id) => "not compared: " + id),
    ];
    const verdict = differences.length ? "DIFFERENT" : incomplete ? "INCOMPLETE, not equal: no difference among the tests both runs hold" : "EQUAL";
    lines.push(verdict + " (" + a.tests.size + " and " + b.tests.size + " tests, " + differences.length + " differences, " + notCompared.length + " not compared)");
    return { code: differences.length ? 1 : incomplete ? 3 : 0, lines };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const [command, fileA, fileB, ...more] = process.argv.slice(2);
    if (command !== "compare" || !fileA || !fileB || more.length) {
        process.stderr.write("usage: node stage-selftest-evidence.mjs compare <output-a> <output-b>\nexit: 0 equal, 1 different, 3 incomplete (NOT equal), 2 usage\n");
        process.exit(2);
    }
    const { code, lines } = compare(fileA, fileB);
    process.stdout.write(lines.join("\n") + "\n");
    process.exitCode = code;
}
