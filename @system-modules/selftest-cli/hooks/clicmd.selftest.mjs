// @DOC CLI command to run this thread's registered selftests (selftest [FILTER...] [--list] [--inventory-json] [--skip-heavy] [--tree-wide] [--first=KEY] [--progress=FILE] [--observe=FILE] [--phase=lead|middle|tail --run-id=ID] [--cancel=FILE] [--destructive] [--benchmarks] [--everywhere] [--concurrency=N])
import fs from "node:fs";
import path from "node:path";

// One report line; @boilerplate/tooling/stage-module-selftest.sh parses `<STATE> <key>[ — <text>] (<ms>ms)`, and
// stage-selftest-report.mjs keeps a PASS line's text as the entry's `note`, so a passing test's measurement
// (ß.selftest.note) reaches a modules-tier report as it reaches selftest.report. A note or a skip reason is one line there. An error of
// several lines keeps its time on the first one, the only line the report reads; the rest follows indented. So a line
// that starts with a state is always the runner's own, whatever a test's text says.
// Pitfall: `.` in the readers' patterns stops at each of these characters, not only at \n.
const NEWLINE = /\r\n|[\n\r\u2028\u2029]/;
const oneLine = (text) => String(text).replace(/\s*[\n\r\u2028\u2029]\s*/g, " ");
export function line(r) {
    const text = r.error ? String(r.error) : r.skipped && r.reason ? oneLine(r.reason) : r.pass && r.note ? oneLine(r.note) : "";
    const [first, ...more] = text.split(NEWLINE);
    const head = (r.skipped ? "SKIP " : r.pass ? "PASS " : "FAIL ") + r.test + (first ? " — " + first : "") + " (" + r.ms + "ms)";
    const below = r.pass === false && r.stack ? [...more, ...r.stack.split(NEWLINE)] : more;
    return [head, ...below.map((l) => "    " + l)].join("\n");
}

// --progress=FILE appends each result's first line as it is known (stage-module-selftest.sh tails it, so a
// watcher sees the first failure while the run goes on). The file must already exist under this instance's
// runtime/: the caller creates it, so this never creates a path and a CLI caller cannot aim it elsewhere.
function runtimeFile(flag, file) {
    if (!path.isAbsolute(file)) return new Error(flag + " needs an absolute path, got " + file);
    let real;
    try {
        real = fs.realpathSync(file);
    } catch (e) {
        return new Error(flag + " file must exist: " + e.message);
    }
    const root = ß.RUNTIME?.root;
    if (typeof root !== "string" || !real.startsWith(fs.realpathSync(root) + path.sep)) return new Error(flag + " file must be under this instance's runtime/: " + real);
    return real;
}

function progressSink(file) {
    const real = runtimeFile("--progress", file);
    return real instanceof Error ? real : (r) => fs.appendFileSync(real, line(r).split("\n")[0] + "\n");
}

// --observe=FILE observes the run (the selftest loader's module.md, "Observation") and writes its stream there, one JSON line
// for each record, after the last test ended. The file must be empty: a stream that follows another one is not readable.
// Pitfall: a progress line holds the error text of a test, which a stream must never hold. So the two files differ, and the
// inode is compared: a symbolic or a hard link is the same file under another name.
function observeSink(file, progress) {
    const real = runtimeFile("--observe", file);
    if (real instanceof Error) return real;
    const { size, dev, ino } = fs.statSync(real);
    if (size > 0) return new Error("--observe file must be empty: " + real);
    const other = progress === undefined ? null : fs.statSync(progress);
    if (other !== null && other.dev === dev && other.ino === ino) return new Error("--observe and --progress need two different files: " + real);
    return (record) => fs.appendFileSync(real, JSON.stringify(record) + "\n");
}

function parse(args) {
    const flags = args.slice(1).filter((a) => a.startsWith("--"));
    const filters = args.slice(1).filter((a) => !a.startsWith("--"));
    // --concurrency=1 runs strictly in registration order: the way to tell whether a failure
    // depends on another module's test running beside it. Absent, the instance config decides.
    const flag = flags.find((a) => a.startsWith("--concurrency="));
    const concurrency = flag === undefined ? undefined : Number(flag.slice("--concurrency=".length));
    if (concurrency !== undefined && !(Number.isInteger(concurrency) && concurrency >= 1)) return new Error("--concurrency needs a positive integer, got " + flag);
    const valueOf = (name) => flags.find((a) => a.startsWith(name + "="))?.slice(name.length + 1);
    // --phase runs one part of a whole-suite run; --run-id ties its three parts together (ß.selftest.mjs phaseRun).
    const phase = valueOf("--phase");
    const phaseRunId = valueOf("--run-id");
    if (phase !== undefined && !ß.selftest.orderedPhases.includes(phase)) return new Error("--phase is one of " + ß.selftest.orderedPhases.join(", ") + ", got " + phase);
    if (phase !== undefined && !phaseRunId && !flags.includes("--list")) return new Error("--phase needs --run-id=ID");
    if (phase === undefined && phaseRunId !== undefined) return new Error("--run-id needs --phase");
    return {
        cancel: valueOf("--cancel"),
        options: {
            // Several filters select the union (the selftest loader's include/select.mjs: substring, or =<key> exact).
            filter: filters,
            destructive: flags.includes("--destructive"),
            benchmarks: flags.includes("--benchmarks"),
            // --everywhere also runs the `once` tests whose representative is another thread.
            everywhere: flags.includes("--everywhere"),
            skipHeavy: flags.includes("--skip-heavy"),
            // --tree-wide also holds the declared tree-wide guards (neither heavy nor ownDriveOnly) whatever the filters select.
            includeTreeWide: flags.includes("--tree-wide"),
            first: flags.filter((a) => a.startsWith("--first=")).map((a) => a.slice("--first=".length)),
            ...(concurrency === undefined ? {} : { concurrency }),
            ...(phase === undefined ? {} : { phase, phaseRunId }),
        },
        list: flags.includes("--list"),
        inventoryJson: flags.includes("--inventory-json"),
        progress: valueOf("--progress"),
        observe: valueOf("--observe"),
    };
}

// The tree-wide guards a run held, for the summary line: stage-selftest-report.mjs reads `; tree-wide: <keys>`
// from it to mark those entries and to total the guards' time outside the drive's filters.
function treeWideKeys(entries) {
    return entries.map((e) => e.test).filter((key) => Boolean(ß.selftest.tests.get(key)?.treeWide));
}

// The line that names the tests which skipped themselves (ß.selftest.skip), or none. stage-selftest-report.mjs reads it:
// a SKIP line alone does not tell such a skip from a test that the runner did not start, because both have a reason. It
// stands before the summary, which a reader takes as the last line of the thread.
export function selfSkippedLine(thread, results) {
    const keys = results.filter((r) => r.selfSkipped === true).map((r) => r.test);
    return keys.length ? [thread + ": skipped by the test itself: " + keys.join(" ")] : [];
}

// The --list label of a tree-wide guard: whether a module drive that does not select its module pulls it in. So
// `selftest --list --tree-wide` with no filter lists exactly the guards every module drive runs.
function guardLabel(t) {
    if (!t?.treeWide) return "";
    return t.ownDriveOnly ? " (tree-wide, own drive only)" : " (tree-wide)";
}

export default async function ({ args }) {
    if (args[0] !== "selftest") return;
    const request = parse(args);
    if (request instanceof Error) return { selftest: request };
    // Before anything loads or runs: --cancel aborts the request that writes FILE, it never starts one.
    if (request.cancel !== undefined) {
        const controller = ß.selftest.requests.get(request.cancel);
        if (!controller) return { selftest: new Error("--cancel: no selftest request on this thread writes " + request.cancel) };
        controller.abort(new Error("--cancel"));
        return { selftest: "cancelled: no further test starts; the request answers once its running tests ended" };
    }
    if (request.progress === undefined || request.list || request.inventoryJson) return { selftest: await answer(request) };
    // Registered before load(): a cancellation that arrives while test files are imported must reach this request.
    const controller = new AbortController();
    ß.selftest.requests.set(request.progress, controller);
    try {
        return { selftest: await answer(request, controller.signal) };
    } finally {
        ß.selftest.requests.delete(request.progress);
    }
}

async function answer(request, signal) {
    const { options } = request;
    // A production thread imports its selftest files here, on the first command, not at boot (the selftest loader's
    // module.md). plan() and the tree-wide labels read only imported tests; a file that fails to import is a FAIL.
    await ß.selftest.load();

    if (request.inventoryJson) {
        return JSON.stringify(ß.selftest.inventory(options));
    }

    if (request.list) {
        const entries = ß.selftest.plan(options);
        const lines = entries.map((e) => (e.skipped ? "SKIP " + e.test + " — " + oneLine(e.reason) : "RUN " + e.test + guardLabel(ß.selftest.tests.get(e.test))));
        const running = entries.filter((e) => e.run).length;
        return [...lines, ß.THREAD + ": " + running + " would run, " + (entries.length - running) + " skipped"].join("\n");
    }

    const onResult = request.progress === undefined ? undefined : progressSink(request.progress);
    if (onResult instanceof Error) return onResult;

    const onRecord = request.observe === undefined ? undefined : observeSink(request.observe, request.progress);
    if (onRecord instanceof Error) return onRecord;

    const results = await ß.selftest.run({ ...options, onResult, signal, ...(onRecord === undefined ? {} : { observe: { onRecord } }) });
    // The tests a cancelled run did not start are SKIPs, so without this entry it would answer as a pass. It names them
    // for stage-selftest-evidence.mjs (notStarted), which must not guess from a result's text; also in the progress file,
    // because the caller can lose the answer.
    if (signal?.aborted) {
        const keys = results.filter((r) => r.cancelled).map((r) => r.test);
        const entry = { test: "(cancelled)", pass: false, ms: 0, error: "the run was cancelled; not started: " + (keys.join(" ") || "none") };
        results.push(entry);
        onResult?.(entry);
    }
    const lines = results.map(line);
    const failed = results.filter((r) => r.pass === false).length;
    const guards = options.includeTreeWide ? treeWideKeys(results) : [];
    const summary = ß.THREAD + ": " + results.length + " tests, " + failed + " failed" + (guards.length ? "; tree-wide: " + guards.join(" ") : "");

    // Error-as-value: failures exit 1 with the report (see cli/module.md)
    const text = [...lines, ...selfSkippedLine(ß.THREAD, results), summary].join("\n");
    return failed > 0 ? new Error(text) : text;
}
