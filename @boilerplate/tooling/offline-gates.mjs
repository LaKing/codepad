#!/usr/bin/env node
// @DOC Read-only aggregate of the offline gates: runs every check-*.mjs beside it against one root and reports command, root, exit code and counts per gate.
//
// Each gate runs as `node <gate>` with no arguments and the working directory set to the root: that is the one
// form every gate accepts (each defaults its root to the working directory). The aggregate passes no flag, so no
// gate's --list or --changed path runs, and it writes nothing into the root.
//
// --framework vets only the framework's own collections: the framework-owned allow-lists cannot cover an
// application's modules, so an application root would otherwise be red for sites its owner cannot list. The
// gates then run in a view, a temporary directory of links to the root's @boilerplate and to the collections
// framework-collections.txt declares (read as module-dirs-allow.mjs reads it). Decision: that list, not the `@`
// prefix, because an application collection may be `@`-named (@codepad-modules). A gate with a line starting
// `// @gate-scope tree` judges the composition (module names, the namespace-scan verdict, factory closure) and
// runs on the root itself, application included.
//
// Decision: the view lives under --scratch (default os.tmpdir()), never under the root: runtime/ is always
// <root>/runtime, and AC "writes nothing into the checked tree" covers ignored paths too. A scratch whose realpath
// is inside the root is refused (exit 2). The view is removed on every exit path: normal end, failure, SIGTERM or
// SIGINT (running gates killed first) and process exit.
//
// Mechanism: the tester's boot selftest @system-modules/tester@dev/selftest@worker/offline-gates.mjs runs this with
// --framework --json on every development boot; offline-gates-propagation.mjs beside it is the fixture. The
// modules tier's lint step, stage-lint.sh, runs it the same way over a candidate, with that test's verdict.
//
// Usage: node @boilerplate/tooling/offline-gates.mjs [--framework] [--json] [--jobs N] [--timeout S] [--scratch DIR] [--gates DIR] [--node PATH] [<root>]
//   --gates  the directory whose check-*.mjs run (default: this file's directory)
//   --node   the Node binary the gates run under (default: this process's)
//
// Exit codes: 0 every gate exited 0; 1 a gate is red (any exit other than 0 and 2, e.g. 1 or namespace-scan's
// 109); 2 a gate could not vet (exit 2, a signal, a timeout, a spawn error), no gate was found, or the view could
// not be built. 2 outranks 1.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readFrameworkCollections } from "./module-dirs-allow.mjs";

const SELF = fs.realpathSync(fileURLToPath(import.meta.url));
const TAIL_LINES = 20;
const OUTPUT_CAP = 1024 * 1024;

function parseArgs(argv) {
    const options = {
        framework: false,
        json: false,
        jobs: Math.min(4, os.availableParallelism()),
        timeout: 120,
        scratch: os.tmpdir(),
        gates: path.dirname(SELF),
        node: process.execPath,
        root: process.cwd(),
    };
    const valued = { "--jobs": "jobs", "--timeout": "timeout", "--scratch": "scratch", "--gates": "gates", "--node": "node" };
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === "--framework") options.framework = true;
        else if (arg === "--json") options.json = true;
        else if (valued[arg] !== undefined && i + 1 < argv.length) options[valued[arg]] = argv[++i];
        else if (arg.startsWith("--")) throw new Error("unknown or incomplete option " + arg);
        else options.root = arg;
    }
    options.jobs = Math.max(1, Number.parseInt(options.jobs, 10) || 1);
    options.timeout = Math.max(1, Number(options.timeout) || 120);
    return options;
}

function inside(child, parent) {
    return child === parent || child.startsWith(parent + path.sep);
}

function listGates(dir) {
    return fs
        .readdirSync(dir)
        .filter((name) => /^check-.+\.mjs$/.test(name))
        .sort()
        .map((name) => {
            const file = path.join(dir, name);
            const tree = /^\/\/ @gate-scope tree\b/m.test(fs.readFileSync(file, "utf8"));
            return { gate: name.slice("check-".length, -".mjs".length), file, scope: tree ? "tree" : "framework" };
        });
}

function summaryOf(name, stdout, stderr) {
    const lines = (text) => text.split("\n").filter((line) => line.trim() !== "");
    const out = lines(stdout);
    const own = out.filter((line) => line.startsWith(name + " OK") || line.startsWith(name + " FAILED"));
    return own.at(-1) ?? out.at(-1) ?? lines(stderr).at(-1) ?? "";
}

// One gate as a child in its own process group, so a timeout or a signal also stops the copy a gate re-execs
// of itself (several restart under --expose-internals).
function runGate(entry, cwd, options, running) {
    return new Promise((resolve) => {
        const started = Date.now();
        const result = { gate: entry.gate, scope: entry.scope, command: options.node + " " + entry.file, cwd, exit: null, signal: null, timedOut: false, error: null };
        let stdout = "";
        let stderr = "";
        let child;
        try {
            child = spawn(options.node, [entry.file], { cwd, detached: true, stdio: ["ignore", "pipe", "pipe"] });
        } catch (err) {
            resolve({ ...result, error: err.code ?? err.message, ms: 0, stdout, stderr });
            return;
        }
        running.add(child);
        const timer = setTimeout(() => {
            result.timedOut = true;
            killGroup(child);
        }, options.timeout * 1000);
        child.stdout.on("data", (chunk) => (stdout = (stdout + chunk).slice(-OUTPUT_CAP)));
        child.stderr.on("data", (chunk) => (stderr = (stderr + chunk).slice(-OUTPUT_CAP)));
        child.on("error", (err) => (result.error = err.code ?? err.message));
        child.on("close", (code, signal) => {
            clearTimeout(timer);
            running.delete(child);
            resolve({ ...result, exit: code, signal, ms: Date.now() - started, stdout, stderr });
        });
    });
}

function killGroup(child) {
    try {
        process.kill(-child.pid, "SIGKILL");
    } catch {
        // The group is already gone.
    }
}

function classify(result) {
    if (result.exit === 0 && !result.timedOut && result.error === null) return "ok";
    if (result.exit === null || result.exit === 2 || result.timedOut || result.error !== null) return "unvetted";
    return "red";
}

async function runAll(gates, cwdFor, options, running) {
    const results = new Array(gates.length);
    let next = 0;
    const worker = async () => {
        while (next < gates.length) {
            const index = next++;
            results[index] = await runGate(gates[index], cwdFor(gates[index]), options, running);
        }
    };
    await Promise.all(Array.from({ length: Math.min(options.jobs, gates.length) }, worker));
    return results;
}

// The view is handed to the report the moment it exists, before any link: a listing or link failure, or a signal,
// while it is being filled then still finds it to remove.
function buildView(root, scratch, report) {
    const realScratch = fs.realpathSync(scratch);
    if (inside(realScratch, root)) throw new Error("scratch " + realScratch + " is inside the checked root " + root);
    const framework = new Set(["@boilerplate", ...readFrameworkCollections().keys()]);
    report.view = fs.mkdtempSync(path.join(realScratch, "offline-gates-view-"));
    for (const name of fs.readdirSync(root)) if (framework.has(name)) fs.symlinkSync(path.join(root, name), path.join(report.view, name));
}

function render(report, results) {
    const out = ["offline-gates root " + report.root + (report.view ? " (framework view " + report.view + ", removed: " + report.viewRemoved + ")" : "")];
    for (const r of results) {
        const exit = r.timedOut ? "timeout" : r.error !== null ? "spawn error " + r.error : r.exit !== null ? "exit " + r.exit : "signal " + r.signal;
        out.push(r.state.toUpperCase().padEnd(8) + " " + r.gate + " " + exit + " " + r.ms + "ms — " + r.summary);
        out.push("         command: " + r.command + " (cwd " + r.cwd + ")");
        for (const line of r.state === "ok" ? [] : r.tail) out.push("         | " + line);
    }
    const bad = results.filter((r) => r.state !== "ok").map((r) => r.gate);
    const c = report.counts;
    out.push(
        bad.length === 0
            ? "offline-gates OK (" + c.total + " gates)"
            : "offline-gates FAILED (" + c.red + " red, " + c.unvetted + " unvetted of " + c.total + " gates: " + bad.join(", ") + ")",
    );
    return out.join("\n") + "\n";
}

async function main() {
    const options = parseArgs(process.argv.slice(2));
    const root = fs.realpathSync(path.resolve(options.root));
    const report = { root, framework: options.framework, scratch: null, view: null, viewRemoved: null, gates: [], counts: { ok: 0, red: 0, unvetted: 0, total: 0 }, exit: 2 };
    const running = new Set();
    const removeView = () => {
        if (report.view === null) return;
        fs.rmSync(report.view, { recursive: true, force: true });
        report.viewRemoved = !fs.existsSync(report.view);
    };
    const onSignal = (signal) => {
        for (const child of running) killGroup(child);
        removeView();
        process.stderr.write("offline-gates: stopped by " + signal + (report.view ? "; view removed: " + report.viewRemoved : "") + "\n");
        process.exit(2);
    };
    process.on("SIGTERM", onSignal);
    process.on("SIGINT", onSignal);
    process.on("exit", removeView);
    let results = [];
    try {
        const gates = listGates(path.resolve(options.gates));
        if (gates.length === 0) throw new Error("no check-*.mjs in " + path.resolve(options.gates) + "; nothing was vetted");
        if (options.framework) {
            report.scratch = path.resolve(options.scratch);
            buildView(root, report.scratch, report);
        }
        results = await runAll(gates, (entry) => (report.view !== null && entry.scope === "framework" ? report.view : root), options, running);
    } catch (err) {
        removeView();
        if (options.json) process.stdout.write(JSON.stringify({ ...report, error: err.message }, null, 2) + "\n");
        process.stderr.write("offline-gates: " + err.message + "\n");
        process.exit(2);
    }
    removeView();
    for (const r of results) {
        r.root = root;
        r.state = classify(r);
        r.summary = summaryOf(r.gate, r.stdout, r.stderr);
        r.stdoutLines = r.stdout.split("\n").filter(Boolean).length;
        r.stderrLines = r.stderr.split("\n").filter(Boolean).length;
        r.tail = (r.stdout + "\n" + r.stderr)
            .split("\n")
            .filter((line) => line.trim() !== "")
            .slice(-TAIL_LINES);
        delete r.stdout;
        delete r.stderr;
        report.counts[r.state] += 1;
    }
    report.counts.total = results.length;
    report.gates = results;
    report.exit = report.counts.unvetted > 0 ? 2 : report.counts.red > 0 ? 1 : 0;
    process.stdout.write(options.json ? JSON.stringify(report, null, 2) + "\n" : render(report, results));
    process.exit(report.exit);
}

main().catch((err) => {
    process.stderr.write("offline-gates: " + (err?.message ?? String(err)) + "\n");
    process.exit(2);
});
