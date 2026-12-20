// @DOC The fake stage instance of the test-stage-selftest-*.mjs regressions: fixture threads as processes of their own, a drive started in the background, and the questions the cases ask about both.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const TOOLING = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(TOOLING, "../..");
const THREAD = path.join(ROOT, "@system-modules/selftest-cli/harness/stage-thread.mjs");
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const read = (file) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "");

// The limit only ends a hopeless wait; it is long because a loaded machine starts a drive slowly.
export async function until(what, test, limit = 60000) {
    for (const end = Date.now() + limit; Date.now() < end; await sleep(20)) if (await test()) return;
    throw new Error("timed out waiting for " + what);
}

// `fixtures`: thread name → its fixture without the name (harness/stage-thread.mjs).
export async function instance(root, fixtures) {
    const threads = new Map();
    fs.mkdirSync(root + "/@boilerplate/tooling", { recursive: true });
    fs.mkdirSync(root + "/runtime/processes/cli", { recursive: true });
    fs.writeFileSync(root + "/@boilerplate/tooling/stage-node-env.sh", "export NODE_BIN='" + process.execPath + "'\n");
    const dir = (name) => root + "/threads/" + name;

    const self = {
        root,
        log: (name) => read(dir(name) + "/requests.log"),
        fault: (name, kind) => fs.writeFileSync(dir(name) + "/fault", kind),
        probeFault: (name, kind, times) => fs.writeFileSync(dir(name) + "/probe-fault", kind + " " + times),
        // Ends the body of a `hold` or `block` test, or the held loading ("m/load").
        release: (name, key) => fs.writeFileSync(dir(name) + "/release-" + key.split("/")[1], ""),
        // A request on this thread was told to stop, natively or over eval.
        cancelled: (name) => /^cancel taken$/m.test(self.log(name)),
        // Ends `key` on the thread `name` only when the cancellation has arrived there: no later test may start then.
        async releaseCancelled(drive, name, key) {
            await until("the cancellation of " + name, () => drive.ended || self.cancelled(name));
            self.release(name, key);
        },
        // [{ what, thread, key, at }] of every body that started or ended
        spans: () =>
            read(root + "/threads/spans.log")
                .split("\n")
                .filter(Boolean)
                .map((l) => l.split(" "))
                .map(([what, thread, key, at]) => ({ what, thread, key, at: Number(at) })),
        started: (key) => self.spans().some((s) => s.what === "start" && s.key === key),
        unfinished: () => self.spans().filter((s) => s.what === "start").length - self.spans().filter((s) => s.what === "end").length,
        forget: () => fs.rmSync(root + "/threads/spans.log", { force: true }),
        progressFiles: () => fs.readdirSync(root + "/runtime/modules-tier").filter((f) => f.startsWith("progress.")),
        failedState: (file) => read(root + "/runtime/modules-tier/" + file),
        async start(name, fixture) {
            fs.mkdirSync(dir(name), { recursive: true });
            fs.rmSync(dir(name) + "/pid", { force: true });
            fs.writeFileSync(dir(name) + "/fixture.json", JSON.stringify({ runner: "current", ...fixture, name }));
            fs.writeFileSync(root + "/runtime/processes/cli/T." + name, "#!/bin/bash\nexec '" + process.execPath + "' '" + THREAD + "' call '" + dir(name) + '\' "$@"\n', {
                mode: 0o755,
            });
            threads.set(name, spawn(process.execPath, [THREAD, "serve", ROOT, dir(name)], { stdio: ["ignore", "ignore", "inherit"] }));
            await until("thread " + name, () => fs.existsSync(dir(name) + "/pid"));
        },
        async kill(name) {
            const child = threads.get(name);
            if (child.exitCode !== null || child.signalCode !== null) return;
            const ended = new Promise((resolve) => child.once("exit", resolve));
            child.kill("SIGKILL");
            await ended;
        },
        killClient: (name) => process.kill(Number(read(dir(name) + "/client.pid")), "SIGKILL"),
        // One CLI call outside the drive, as another caller makes it.
        async cli(name, ...args) {
            const child = spawn(root + "/runtime/processes/cli/T." + name, args, { stdio: ["ignore", "pipe", "pipe"] });
            let out = "";
            child.stdout.on("data", (d) => (out += d));
            await new Promise((resolve) => child.once("close", resolve));
            return out;
        },
        // What a drive can leave in a live thread, "clean" when nothing: a wrapped run, a prepared signal, a request.
        async leftovers(name) {
            const out = await self.cli(name, "eval", "return ß.selftest.run.name + ' ' + typeof globalThis.stageSelftestRequests + ' ' + ß.selftest.requests.size");
            return out.includes("run undefined 0") ? "clean" : out;
        },
        // A running drive: { signal(name, group), done: Promise of { code, out, ms, at, report } }. The times are short so that
        // the cases end soon; `times` is STAGE_SELFTEST_TIMES.
        drive(args, { jobs, times = "0.3 8 0.4 0.4" } = {}) {
            const env = { ...process.env, STAGE_SELFTEST_TIMES: times };
            delete env.STAGE_SELFTEST_JOBS;
            if (jobs) env.STAGE_SELFTEST_JOBS = String(jobs);
            const started = Date.now();
            const child = spawn("bash", [TOOLING + "/stage-module-selftest.sh", root, "T", ...args], { env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
            const state = { out: "", ended: false };
            for (const stream of [child.stdout, child.stderr]) stream.setEncoding("utf8").on("data", (d) => (state.out += d));
            state.done = new Promise((resolve) =>
                child.once("close", (code) => {
                    state.ended = true;
                    const at = Date.now();
                    const json = state.out.match(/^== .*selftest\.report\n(.*)$/m)?.[1];
                    const report = json ? JSON.parse(json) : [];
                    const entry = (test, thread) => report.find((e) => e.test === test && (thread === undefined || e.thread === thread));
                    resolve({ code, out: state.out, ms: at - started, at, report, entry });
                }),
            );
            state.signal = (name, group) => process.kill(group ? -child.pid : child.pid, name);
            return state;
        },
        close: () => Promise.all([...threads.keys()].map(self.kill)),
    };
    for (const [name, fixture] of Object.entries(fixtures)) await self.start(name, fixture);
    return self;
}

// Runs the cases named on the command line, or all, each with instances of its own under <scratch-dir>/<case>. The first
// one measures wall time and runs alone; the others mostly wait, so they run side by side.
export async function runCases(cases, passed) {
    const [scratch, ...only] = process.argv.slice(2);
    // Checked as a whole before anything runs: a name is also the path of a directory that is removed below, and an
    // inherited one ("toString") would pass without testing anything.
    const unknown = only.filter((name) => !Object.hasOwn(cases, name));
    if (!scratch || unknown.length) {
        const why = unknown.length ? "no such case: " + unknown.join(" ") + "\n" : "";
        process.stderr.write(why + "usage: node " + path.basename(process.argv[1]) + " <scratch-dir> [<case>...]\ncases: " + Object.keys(cases).join(" ") + "\n");
        process.exit(2);
    }
    let failed = 0;
    const one = async (name) => {
        const made = [];
        const make = async (fixtures, part = "one") => {
            const inst = await instance(path.resolve(scratch, name, String(part)), fixtures);
            made.push(inst);
            return inst;
        };
        const started = Date.now();
        try {
            const note = await cases[name](make);
            process.stdout.write("  ok   " + name + " (" + (Date.now() - started) + " ms)" + (note ? ": " + note : "") + "\n");
        } catch (error) {
            failed++;
            process.stdout.write("  FAIL " + name + "\n" + error.stack + "\n");
        }
        for (const inst of made) await inst.close();
        fs.rmSync(path.resolve(scratch, name), { recursive: true, force: true });
    };
    const [first, ...rest] = only.length ? new Set(only) : Object.keys(cases);
    await one(first);
    const lane = async () => {
        while (rest.length) await one(rest.shift());
    };
    await Promise.all([lane(), lane(), lane(), lane()]);
    if (!failed) process.stdout.write(passed + "\n");
    process.exit(failed ? 1 : 0);
}

// The largest number of threads with a body running at once, and the keys of `others` that ran beside another thread's.
export function overlap(spans, others = () => false) {
    const open = new Map();
    const mixed = new Set();
    let most = 0;
    for (const s of spans) {
        if (s.what === "end") open.delete(s.thread + " " + s.key);
        else open.set(s.thread + " " + s.key, s);
        const held = [...open.values()];
        const threads = new Set(held.map((h) => h.thread)).size;
        most = Math.max(most, threads);
        if (threads > 1) for (const h of held) if (others(h.key, h.thread)) mixed.add(h.key);
    }
    return { most, mixed: [...mixed] };
}

// The `timing:` figures of a drive against the bodies' own log. `isLead(key)`: the key belongs to a lead phase.
export function checkTiming(out, spans, isLead, jobs) {
    const number = (pattern) => Number(out.match(pattern)[1]);
    const requests = [...out.matchAll(/^timing: {3}(\S+) ([\d.]+) s, /gm)].map((m) => ({ thread: m[1], s: Number(m[2]) }));
    const [, whole, waits, chain] = out.match(/^timing: critical path ([\d.]+) s, of it ([\d.]+) s between requests: (.*)$/m);
    const path = chain
        .split(", ")
        .map((step) => step.match(/^(\S+) (\S+) ([\d.]+) s$/))
        .map((m) => ({ phase: m[1], thread: m[2], s: Number(m[3]) }));
    const rounding = 0.05 * (path.length + 2);
    const sum = (list) => list.reduce((n, r) => n + r.s, 0);
    assert.ok(Math.abs(whole - waits - sum(path)) <= rounding, "the critical path is its requests and the time between them\n" + chain);
    const [first, last] = [Math.min(...spans.map((s) => s.at)), Math.max(...spans.map((s) => s.at))];
    assert.ok(whole >= (last - first) / 1000 - rounding, "the path covers every body: " + whole + " s, logged " + (last - first) + " ms");
    assert.ok(whole <= number(/^timing: selftest wall ([\d.]+) s/m) + rounding, "the path is longer than the wall time");
    for (const thread of new Set(spans.map((s) => s.thread))) {
        let [open, busy, since] = [0, 0, 0];
        for (const s of spans.filter((s) => s.thread === thread)) {
            if (s.what === "start" && open++ === 0) since = s.at;
            if (s.what === "end" && --open === 0) busy += s.at - since;
        }
        const told = sum(requests.filter((r) => r.thread === thread));
        assert.ok(told >= busy / 1000 - 0.2, thread + ": requests " + told + " s, logged " + busy + " ms");
    }
    if (jobs === 1) return assert.equal(path.length, requests.length, "one after another, every request is on the path");
    // The lead part ends with the thread whose lead bodies ended last, and each request on it began after the one before.
    const lead = path.filter((r) => r.phase === "lead").map((r) => spans.filter((s) => s.thread === r.thread && isLead(s.key)));
    const phased = new Set([...out.matchAll(/^(\S+): lead phase done/gm)].map((m) => m[1]));
    assert.equal(lead.at(-1)[0].thread, spans.findLast((s) => phased.has(s.thread) && isLead(s.key)).thread);
    assert.ok(lead.length > 1, "more threads than lanes: the path shows the bound");
    for (let i = 1; i < lead.length; i++) assert.ok(lead[i][0].at >= lead[i - 1].at(-1).at, "two requests of the path ran side by side");
    assert.ok(number(/^timing: lower bound with unlimited threads side by side ([\d.]+) s$/m) < Number(whole), "the bound costs time");
}
