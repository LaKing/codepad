// @DOC The request loop of stage-module-selftest.sh: asks the threads of a stage instance for their selftests, one after another or (--all) with ordered phases side by side, and ends cleanly on a signal.
//
// Usage (stage-module-selftest.sh only): node stage-selftest-run.mjs --mode=filter|all|named --instance= --tooling= --state= --lines= --jobs=N [--thread=T.<name>]... [--key=]... [--name=]... [--first=]... [--results=<file> --module=<collection>/<module>... --basis=<file>]
//   --lines   gets `<thread>\t<CLI output line>` per line, what stage-selftest-report.mjs reads; the output streams to stdout
//   --thread  the CLI links in the order to ask; --key the selftest filters; --name the --tests keys; --first as for the CLI
// Exit: 0 all passed, 1 a failure or a signal (the script turns that into 128 + signal). The rules it follows are in stage-module-selftest.sh's header.
// STAGE_SELFTEST_TIMES (tests only): "<retry> <retry deadline> <notice> <probe limit>" in seconds.
import fs from "node:fs";
import { notStarted, parseResult, reconcile, timing } from "./stage-selftest-evidence.mjs";
import { createThread } from "./stage-selftest-thread.mjs";
import { partition } from "./stage-selftest-partition.mjs";
import { described, together } from "./stage-selftest-pool.mjs";
import { planned, planReuse } from "./stage-selftest-reuse.mjs";

const argv = process.argv.slice(2);
const all = (name) => argv.filter((a) => a.startsWith("--" + name + "=")).map((a) => a.slice(name.length + 3));
const one = (name) => all(name)[0];
const mode = one("mode");
const jobs = Number(one("jobs"));
let keys = all("key");
const started = Date.now();
const [retry, total, notice, limit] = (process.env.STAGE_SELFTEST_TIMES || "15 1200 30 10").split(" ").map((s) => Number(s) * 1000);

let failed = false;
const answered = new Set(); // the keys of the result lines; never searched for in the text, which can quote any result
const print = (line) => process.stdout.write(line + "\n");
// A reader that went away must not end the drive before the threads are clean.
process.stdout.on("error", () => {});
function keep(name, lines) {
    for (const r of lines.map(parseResult)) if (r) answered.add(r.test);
    if (lines.some((l) => l.startsWith("FAIL "))) failed = true;
    fs.appendFileSync(one("lines"), lines.map((l) => name + "\t" + l + "\n").join(""));
}
const wakers = new Set();
const ctx = {
    instance: one("instance"),
    tooling: one("tooling"),
    state: one("state"),
    deadline: started + total,
    cancelled: false,
    times: { retry, notice, limit },
    print,
    fail: (name, entry, text) => entryLine(name, "FAIL " + name + "/(" + entry + ") — " + text),
    sleep: (ms) =>
        new Promise((resolve) => {
            const end = () => {
                wakers.delete(end);
                clearTimeout(timer);
                resolve();
            };
            const timer = setTimeout(end, ms);
            wakers.add(end);
        }),
};
function entryLine(name, line) {
    print(line);
    keep(name, [line]);
}

const threads = all("thread").map((cliName) => createThread(ctx, cliName));
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"])
    process.on(signal, () => {
        if (ctx.cancelled) return;
        ctx.cancelled = true;
        print("cancelled by a signal: no further request starts; waiting for the running tests to end and clean up");
        for (const end of [...wakers]) end();
        for (const thread of threads) thread.cancel();
    });

const secondsSince = (t) => Math.round((Date.now() - t) / 1000);
const notRunning = (thread) => print(thread.name + ": not running (task thread or stopped), skipped");
const LOST = "the reply to its first probe stayed incomplete, so its tests and what runs on it are not known";
// PASS and SKIP lines streamed already where the runner writes a progress file; failures with their stacks and the
// summary are printed here.
function printReply(thread, result) {
    const streams = thread.features.includes("progress");
    print(
        result.out
            .trimEnd()
            .split("\n")
            .filter((l) => !streams || !/^(PASS|SKIP) /.test(l))
            .join("\n"),
    );
}

// --results: the modules whose stored results are valid lose their filter before the first request.
async function reuse() {
    const { reused, lines, notes, basis } = planReuse({ file: one("results"), root: one("instance"), modules: all("module"), threads: await planned(threads, jobs), failed: all("first") });
    for (const note of notes) print(note);
    keys = keys.filter((key) => !reused.has(key));
    keep("-", lines);
    if (basis) fs.writeFileSync(one("basis"), JSON.stringify(basis));
}

// Filter and --tests mode: one thread after another, each with every key (an older one with one key per request).
async function oneByOne() {
    const heavy = mode === "filter" ? ["--skip-heavy"] : [];
    const first = all("first").map((key) => "--first=" + key);
    const older = [];
    let worker = false;
    for await (const { thread, state } of described(threads, jobs, ctx)) {
        if (state === "absent") notRunning(thread);
        if (state === "lost") {
            ctx.fail(thread.name, "incomplete", LOST);
            if (thread.name === "worker") worker = true;
        }
        if (state !== "running") continue;
        if (ctx.cancelled) break;
        const t0 = Date.now();
        const guards = mode === "filter" && thread.features.includes("tree-wide") ? ["--tree-wide"] : [];
        const current = ["filters", "list", "skip-heavy", "first", "progress"].every((f) => thread.features.includes(f));
        if (!keys.length && !guards.length) {
            // It answered the features probe, so it is running: not an unreachable worker.
            if (thread.name === "worker") worker = true;
            print(thread.name + ": no module filter and no tree-wide guards, not asked");
            continue;
        }
        if (!current && mode === "named") {
            // An older runner reads `=<key>` as a substring that matches nothing: asking it would prove nothing.
            print(thread.name + ": older runner without exact test selection, not asked");
            older.push(thread.name);
            continue;
        }
        let reached = true;
        for (const args of current ? [[...keys, ...heavy, ...guards, ...first]] : keys.map((key) => [key])) {
            if (ctx.cancelled) break;
            const result = await thread.request(args);
            if (result.unreachable) {
                // A service seen by an earlier probe must not silently disappear from the drive.
                if (thread.task) notRunning(thread);
                else ctx.fail(thread.name, "incomplete", "the service answered its probe but was unreachable at its test request");
                reached = false;
                break;
            }
            if (result.notStarted) break;
            printReply(thread, result);
            keep(thread.name, result.lines);
            if (result.code !== 0) failed = true;
            if (!result.complete) ctx.fail(thread.name, "incomplete", "its reply ended without the CLI's closing line; the results it streamed are kept");
        }
        if (!reached) continue;
        if (thread.name === "worker") worker = true;
        print(thread.name + ": done in " + secondsSince(t0) + " s");
    }
    if (!ctx.cancelled) workerCheck(worker);
    // A named key without a result line from any thread is a failure of its own: not registered, registered only on a
    // thread that is not running, or held by an older thread that was not asked.
    for (const key of all("name")) {
        if (answered.has(key)) continue;
        const why = ctx.cancelled ? "the drive was cancelled before it ran" : "no running thread reported this test: it is not registered, or only on a thread that is not running";
        entryLine("-", "FAIL " + key + " — " + why + (older.length ? "; older threads not asked: " + older.join(" ") : ""));
    }
}

// Every thread skipped as "not running" would otherwise read as a module without tests: an instance that is down or
// mid-restart. The worker is a service thread on every instance, so its absence fails the drive; a root-only drive
// included, since the worker holds most tree-wide guards.
function workerCheck(reached) {
    if (!reached) ctx.fail("worker", "unreachable", "the worker thread's CLI did not answer: the instance is down or restarting");
}

const pool = (items, run) => together(items, jobs, run);

async function wholeSuite() {
    const runId = started.toString(36) + "-" + process.pid;
    const spans = [];
    let stopped = null; // why no further request starts
    const halted = () => ctx.cancelled || stopped !== null;
    const stop = (thread, what) => {
        stopped ??= "stopped by " + thread.name + ": " + what;
        ctx.fail(thread.name, "not-idle", what + "; no further request starts");
    };

    const states = await pool(threads, (thread) => (ctx.cancelled ? null : thread.describe()));
    let present = threads.filter((thread, i) => states[i] === "running" && !thread.task);
    for (const [i, thread] of threads.entries()) {
        if (states[i] === "absent") notRunning(thread);
        if (states[i] === "lost") stop(thread, LOST);
        if (thread.task) print(thread.name + ": running task thread, exits when its task ends: not asked, its tests did not run");
    }
    if (!ctx.cancelled) workerCheck(threads.some((thread, i) => thread.name === "worker" && states[i] !== "absent"));
    // The inventory comes first: what a later stop, loss or restart leaves out is then named, never silently absent.
    await pool(present, async (thread) => {
        thread.results = [];
        if (ctx.cancelled || !thread.features.includes("list")) return;
        thread.expected = await thread.list();
        if (!thread.expected) ctx.fail(thread.name, "incomplete", "its test list did not arrive, so missing tests cannot be named");
    });
    for (const thread of threads) {
        if (ctx.cancelled) break;
        // describe() saw the others idle, and a test list runs no test.
        const left = thread.busy && (await thread.idle(true));
        if (left && !ctx.cancelled) stop(thread, "still runs before the first request: " + left);
    }
    present = partition(present, one("partition"), one("inventory"));
    const setup = Date.now() - started;
    async function step(thread, phase, args, lane = 0) {
        if (halted() || thread.lost) return;
        // Every request costs a client process and an idle check, so a later phase with nothing left is not sent. The
        // lead phase always is: it opens the thread's record of this run, which the later phases need.
        const reported = new Set(thread.results.map((r) => r.test));
        if (thread.asked && thread.expected?.every((key) => reported.has(key))) return;
        const result = await thread.request(args);
        if (result.notStarted) return void (thread.lost = "its cancellation signal could not be prepared");
        if (result.unreachable || !result.complete) {
            thread.lost = "its process or its reply was lost";
            ctx.fail(
                thread.name,
                "incomplete",
                result.unreachable ? "it answered before the run and is not reachable now" : "its reply ended without the CLI's closing line; the results it streamed are kept",
            );
        }
        if (result.unreachable) return;
        thread.asked = true;
        const unstarted = notStarted(result.results);
        thread.unstarted = [...unstarted];
        const lines = result.lines.filter((line) => !unstarted.has(parseResult(line)?.test));
        const results = result.results.filter((r) => !unstarted.has(r.test));
        thread.results.push(...results);
        spans.push({ phase, lane, thread: thread.name, start: result.start, end: result.end, results });
        printReply(thread, result);
        keep(thread.name, lines);
        if (result.code !== 0) failed = true;
        print(thread.name + ": " + (phase === "middle" ? "" : phase + " phase ") + "done in " + Math.round((result.end - result.start) / 1000) + " s");
        if (!result.proved) return stop(thread, "the end of its request could not be proved");
        const left = ctx.cancelled ? null : await thread.idle(false);
        if (left && !ctx.cancelled) stop(thread, "still runs after its request: " + left);
    }
    const phased = present.filter((thread) => jobs > 1 && thread.features.includes("ordered-phases") && thread.lanes !== 1);
    const phase = (name) => (thread, lane) => step(thread, name, ["--phase=" + name, "--run-id=" + runId], lane);
    await pool(phased, phase("lead"));
    for (const thread of present) await (phased.includes(thread) ? phase("middle")(thread) : step(thread, "middle", []));
    await pool(phased, phase("tail"));

    const cause = ctx.cancelled ? "cancelled by a signal" : stopped;
    for (const thread of present) {
        const why = cause ?? thread.lost ?? "no request reported them";
        if (thread.expected) for (const line of reconcile(thread.name, thread.expected, thread.results, why)) entryLine(thread.name, line);
        // An older thread gives no list, so only what its cancelled request did not start can be named.
        else if (thread.unstarted?.length) entryLine(thread.name, reconcile(thread.name, thread.unstarted, [], why)[0]);
        else if (!thread.asked) ctx.fail(thread.name, "not-run", "none of its tests ran, and their names are not known: " + why);
    }
    if (spans.length) for (const line of timing({ spans, setup, wall: Date.now() - started, jobs })) print(line);
}

try {
    if (mode === "filter" && one("results")) await reuse();
    await (mode === "all" ? wholeSuite() : oneByOne());
} catch (error) {
    entryLine("-", "FAIL (incomplete) — the driver itself failed: " + String(error.message).split(/[\r\n]/)[0]);
    process.stderr.write(error.stack + "\n");
}
// Also for requests that ended before the signal: a body past its deadline outlives its request.
if (ctx.cancelled) await Promise.all(threads.map((thread) => thread.settle()));
if (ctx.cancelled) entryLine("-", "FAIL (cancelled) — the drive got a signal; what it had not started did not run");
process.exitCode = failed ? 1 : 0;
