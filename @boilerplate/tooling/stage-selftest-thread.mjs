// @DOC One thread of a stage instance as stage-selftest-run.mjs drives it: its CLI calls, a selftest request with streamed results, the proof that the thread is idle, and the cancellation of a request.
//
// `ctx`, shared by every thread of a drive: instance, tooling, state (directory of the progress files), deadline (of
// the busy retries, one for the drive), cancelled (true after a signal), times { retry, notice, limit } in ms,
// print(line), fail(thread name, entry name, text), sleep(ms) (a cancellation ends it early).
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { call as callCli } from "./stage-selftest-call.mjs";
import { parseResult } from "./stage-selftest-evidence.mjs";
import { cancel as cancelSnippet, prepare, probe, snippet } from "./stage-selftest-remote.mjs";

const BLOCKED = "does not answer, its event loop is blocked; waiting";
const PROGRESS_POLL_MS = 100;
const PROOF_POLL_MS = 1000;
const FIRST_PROBE_RETRIES = 3;

const bodies = (answer) => (answer?.inFlight ?? []).map((t) => t.key + " (" + Math.round(t.ms / 1000) + " s" + (t.overdue ? " past its deadline" : "") + ")").join(", ");
const isBusy = (answer) => answer.running === true || (answer.inFlight ?? []).length > 0;

export function createThread(ctx, cliName) {
    const name = cliName.split(".").pop();
    const thread = { name, features: [], lanes: null, request, idle, settle, describe, list, plan, cancel: () => active?.cancel() };
    let identity = null; // of the process that answered describe(): a restarted thread proves nothing about the old one
    let known = ""; // the bodies the last answer named
    let active = null;
    let since = null; // start of the first request of this drive that the runner took
    const reported = new Set(); // the keys those requests answered for

    const call = (args) => callCli(ctx, cliName, args);

    // { answer } from a thread that replied, { refused } from one that has no process, { broken } when the reply got
    // lost: true for a connection the process closed under the request (EPIPE).
    async function ask(fn, ...args) {
        const reply = await call(["eval", snippet(fn, ...args)]);
        if (reply.refused) return { refused: true };
        if (!reply.complete) return { broken: /EPIPE/.test(reply.out) };
        const line = reply.out.split("\n").find((l) => l.startsWith("{"));
        return { answer: line ? JSON.parse(line) : {} };
    }

    // Waits for `promise` without a limit and says what it waits for: after `first` ms, then at every notice.
    async function patient(promise, first, text) {
        let timer;
        const notice = () => {
            ctx.print(name + ": " + text());
            timer = setTimeout(notice, ctx.times.notice);
        };
        timer = setTimeout(notice, first);
        try {
            return await promise;
        } finally {
            clearTimeout(timer);
        }
    }

    // The first probe: "running", "absent" (no process, or EPIPE: it is going down) or "lost" (its reply stayed
    // incomplete). A lost thread is never skipped in silence: it can hold tests, and a body may run on it.
    async function describe() {
        for (let retries = 0; ; retries++) {
            const { answer, refused, broken } = await ask(probe, null, false);
            if (refused || broken) return "absent";
            if (answer) {
                identity = answer.identity ?? null;
                thread.identity = identity;
                thread.ready = answer.ready === true;
                thread.ephemeral = answer.ephemeral === true;
                thread.busy = isBusy(answer);
                thread.features = answer.features ?? [];
                thread.lanes = answer.lanes ?? null;
                thread.mode = answer.mode ?? null;
                thread.task = answer.task === true;
                return "running";
            }
            if (retries === FIRST_PROBE_RETRIES || ctx.cancelled) return "lost";
            ctx.print(name + ": the reply to the first probe is incomplete; asking again in " + ctx.times.retry / 1000 + " s");
            await ctx.sleep(ctx.times.retry);
        }
    }

    // The keys a whole run holds here, skipped tests included, or null when the list did not arrive.
    async function list() {
        const reply = await call(["selftest", "--list"]);
        if (!reply.complete || reply.code !== 0) return null;
        const lines = reply.out.split("\n").filter((l) => /^(RUN|SKIP) \S/.test(l));
        thread.skipped = lines.filter((l) => l.startsWith("SKIP ")).map((l) => l.split(" ")[1]);
        thread.listed = reply.out.split("\n").includes(name + ": " + (lines.length - thread.skipped.length) + " would run, " + thread.skipped.length + " skipped");
        return lines.map((l) => l.split(" ")[1]);
    }

    // The keys a filter drive would run here for their modules, or null when the list did not arrive. A tree-wide guard is
    // not among them, because every drive holds it: `thread.guards` names those apart. One that runs only in its own module's drive is a test of that module like the others.
    async function plan() {
        if (!["list", "skip-heavy"].every((f) => thread.features.includes(f))) return null;
        const reply = await call(["selftest", "--list", "--skip-heavy"]);
        if (!reply.complete || reply.code !== 0) return null;
        const listed = reply.out.split("\n").filter((l) => /^(RUN|SKIP) \S/.test(l));
        thread.held = listed.map((l) => l.split(" ")[1]); // the tests that a filter drive leaves out included
        const lines = listed.filter((l) => l.startsWith("RUN "));
        const isGuard = (l) => l.endsWith(" (tree-wide)");
        thread.guards = lines.filter(isGuard).map((l) => l.split(" ")[1]);
        return lines.filter((l) => !isGuard(l)).map((l) => l.split(" ")[1]);
    }

    // Null when no test body runs here, else what does. A runner without running() and inFlight() cannot say: there
    // the complete reply of its last request is the proof. A lease another caller holds, and before the first request
    // any body, is waited for until the shared deadline; a body this drive left already had its grace inside run().
    async function idle(before) {
        for (;;) {
            const { answer, refused } = await ask(probe, null, false);
            if (refused) return null;
            if (answer && !isBusy(answer)) return null;
            known = bodies(answer);
            const waits = before || !answer || answer.running === true;
            const what = !answer ? "its state did not arrive" : known || "its runner is held by another caller";
            if (!waits || ctx.cancelled || Date.now() >= ctx.deadline) return what;
            ctx.print(name + ": runner busy (" + (known || "boot tester") + "); retrying in " + ctx.times.retry / 1000 + " s");
            await ctx.sleep(ctx.times.retry);
        }
    }

    // The bodies that requests of this drive left behind. Every one is past its deadline, because a request answers only
    // when its other bodies ended. A body of another caller is not waited for: its key was not reported to this drive,
    // or its deadline passed before this drive's first request. Limit: another caller's overdue body of a key that this
    // drive ran too, started after its first request, cannot be told apart and is waited for as well.
    const ownBodies = (answer) => (answer.inFlight ?? []).filter((t) => t.overdue && reported.has(t.key) && t.ms <= Date.now() - since);

    // After a cancellation, in every mode: waits for what any request of this drive left here, not only the last one. A
    // runner without inFlight() cannot say; there the complete reply is the proof.
    async function settle() {
        return since === null || (await prove());
    }

    // Waits until the thread runs no test body: with `id`, the request whose client was lost, none at all, since the
    // thread's own record replaces the missing reply; without it, none of this drive's. No time limit ends this: a
    // body still running would work on fixtures after the drive said it was done. False: the process is gone, so what
    // it ran cannot be proved to have cleaned up.
    async function prove(id = null) {
        let noticed = Date.now();
        for (;;) {
            // The cancellation goes first: the probe of a lost request answers only when the test files are loaded, and
            // the request starts its tests at that moment.
            const asked = id === null ? ask(probe, null, false) : sendCancel(id).then(() => ask(probe, id, true));
            const { answer: state, refused } = await patient(asked, ctx.times.limit, () => BLOCKED);
            const answer = id === null && state ? { ...state, running: false, inFlight: ownBodies(state) } : state;
            if (refused || (answer && identity && answer.identity !== identity)) {
                since = null; // said once; a later settle() has nothing to wait for
                const what = id === null ? ", so whether a test of this drive still ran there is not known" : " before its request ended";
                ctx.fail(name, "cleanup-unproved", "its process " + (refused ? "is gone" : "was replaced") + what + (known ? "; last seen running: " + known : ""));
                return false;
            }
            if (answer) {
                known = bodies(answer);
                if (!isBusy(answer) && !answer.request) return true;
            }
            if (Date.now() - noticed >= ctx.times.notice) {
                noticed = Date.now();
                ctx.print(name + ": waiting for " + (known || (answer?.request ? "its request, which is still loading" : "its runner")) + " to end");
            }
            await new Promise((resolve) => setTimeout(resolve, Math.min(PROOF_POLL_MS, ctx.times.retry)));
        }
    }

    // True when the thread took the cancellation of request `id` (a progress file, or a prepared token).
    async function sendCancel(id) {
        if (thread.features.includes("cancel")) return (await call(["selftest", "--cancel=" + id])).code === 0;
        return (await ask(cancelSnippet, id)).answer?.cancelled === true;
    }

    // Prints each result line of `file` as it is written. The driver process is the only writer of its output, so lines of
    // threads that run side by side never mix. stop() reads the rest and answers every line.
    function stream(file) {
        const fd = fs.openSync(file, "r");
        const decoder = new StringDecoder("utf8");
        const chunk = Buffer.alloc(65536);
        const lines = [];
        let rest = "";
        const read = () => {
            for (let n = fs.readSync(fd, chunk); n > 0; n = fs.readSync(fd, chunk)) rest += decoder.write(chunk.subarray(0, n));
            const whole = rest.split("\n");
            rest = whole.pop();
            for (const line of whole) ctx.print(name + ": " + line);
            lines.push(...whole);
        };
        const timer = setInterval(read, PROGRESS_POLL_MS);
        return () => {
            clearInterval(timer);
            read();
            fs.closeSync(fd);
            return lines;
        };
    }

    async function attempt(args) {
        const native = thread.features.includes("cancel");
        const file = thread.features.includes("progress") ? path.join(ctx.state, "progress." + randomUUID()) : null;
        const id = native ? file : "stage-" + randomUUID();
        const nothing = { results: [], lines: [], out: "", start: Date.now(), end: Date.now() };
        if (!native) {
            const { answer, refused } = await ask(prepare, id);
            if (refused) return { ...nothing, unreachable: true };
            if (!answer?.prepared || ctx.cancelled) {
                await prove(id);
                if (!answer?.prepared) ctx.fail(name, "not-prepared", "a cancellation signal could not be prepared, so its tests were not started");
                return { ...nothing, notStarted: true };
            }
        }
        const token = !native && thread.features.includes("first") ? ["--first=" + id] : [];
        if (file) {
            fs.writeFileSync(file, "", { flag: "wx" });
            if (process.getuid() === 0) execFileSync("chown", ["codepad:codepad", file]);
        }
        const stop = file ? stream(file) : () => [];
        const start = Date.now();
        try {
            let ended = false;
            const reply = call(["selftest", ...args, ...token, ...(file ? ["--progress=" + file] : [])]);
            // A cancellation can overtake the request on its way to the thread, so it is sent until it is taken.
            const cancelling = { done: Promise.resolve() };
            const cancelNow = () => {
                cancelling.done = (async () => {
                    while (!ended && !(await sendCancel(id))) await new Promise((resolve) => setTimeout(resolve, PROOF_POLL_MS / 4));
                    if (!ended) known = bodies((await ask(probe, null, false)).answer);
                })();
                patient(reply, ctx.times.notice, () => "cancelled; waiting for " + (known || "its running tests") + " to end");
            };
            active = { cancel: cancelNow };
            const { code, out, complete, refused } = await reply;
            ended = true;
            active = null;
            await patient(cancelling.done, ctx.times.limit, () => BLOCKED);
            const end = Date.now();
            const busy = /^FAIL \(suite-busy\)/m.test(out);
            const gone = code !== 0 && !complete && (refused || /EPIPE/.test(out)) && !/^(PASS|FAIL|SKIP) /m.test(out);
            const unreachable = gone && !(file && fs.statSync(file).size > 0);
            let proved = true;
            if (!complete && !(unreachable && refused)) proved = await prove(id);
            const streamed = stop();
            const lines = complete ? out.split("\n") : streamed;
            const results = lines.map(parseResult).filter(Boolean);
            if (proved && !busy && !unreachable) {
                since ??= start;
                for (const r of results) reported.add(r.test);
            }
            return { code, out, complete, busy, unreachable, proved, lines, results, start, end };
        } finally {
            active = null;
            if (file) fs.rmSync(file, { force: true });
        }
    }

    // One selftest request, asked again while another caller (the boot tester) holds the runner.
    async function request(args) {
        for (;;) {
            const result = await attempt(args);
            if (!result.busy || ctx.cancelled || Date.now() >= ctx.deadline) return result;
            ctx.print(name + ": runner busy (boot tester); retrying in " + ctx.times.retry / 1000 + " s");
            await ctx.sleep(ctx.times.retry);
            if (ctx.cancelled) return result;
        }
    }

    return thread;
}
