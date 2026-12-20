#!/usr/bin/env node
// @DOC Boot-free selftest profile — reads a selftest.report and prints the slowest tests and modules with their ms, totals per thread and per module.
//
// Where the boot tester's suite spends its time, from the per-test `ms` the runner already records
// (@boilerplate-loaders/selftest/ß.selftest.mjs) and the per-thread suite wall time the tester
// writes (`suites`, @system-modules/tester@dev/module@tester.mjs). No framework, no database: it
// reads one file.
//
// `ms` is a test's own time, from its start to its end. Inside a thread the runner runs modules
// side by side, so a thread's summed `ms` exceeds its wall time; the ratio is how much the
// concurrency bought. A report written before results carried `thread` groups them as
// "(unattributed)": the test key alone does not name the thread (a `selftest/` test runs on every
// thread).
//
// Usage:
//   node @boilerplate/tooling/selftest-profile.mjs                 # newest runtime/log/*/threads/*.tester/*/selftest.report
//   node @boilerplate/tooling/selftest-profile.mjs <file> [--top N]
//
// <file> is a selftest.report, or text that contains one from a line holding only "{" to the end
// (devpanel's collect-selftest-report output prints a few summary lines before the report).
//
// Exit codes: 0 printed, 2 no report found, or the input could not be read or parsed (not a profile).

import fs from "node:fs";
import path from "node:path";

const USAGE = "usage: node @boilerplate/tooling/selftest-profile.mjs [<selftest.report>] [--top N]";

function fail(message) {
    console.error("selftest-profile: " + message);
    process.exit(2);
}

function parseArgs(argv) {
    let file = null;
    let top = 20;
    for (let i = 0; i < argv.length; i++) {
        if (argv[i] === "--top") {
            top = Number(argv[++i]);
            if (!Number.isInteger(top) || top < 1) fail("--top needs a positive integer\n" + USAGE);
        } else if (argv[i] === "--help" || argv[i] === "-h") {
            console.log(USAGE);
            process.exit(0);
        } else if (file === null) file = argv[i];
        else fail("unexpected argument " + argv[i] + "\n" + USAGE);
    }
    return { file, top };
}

// The newest boot tester report under runtime/log, by modification time.
function newestReport() {
    const root = "runtime/log";
    const found = [];
    if (!fs.existsSync(root)) return null;
    for (const run of fs.readdirSync(root)) {
        const threads = path.join(root, run, "threads");
        if (!fs.existsSync(threads) || !fs.statSync(threads).isDirectory()) continue;
        for (const thread of fs.readdirSync(threads).filter((t) => t.endsWith(".tester"))) {
            for (const attempt of fs.readdirSync(path.join(threads, thread))) {
                const file = path.join(threads, thread, attempt, "selftest.report");
                if (fs.existsSync(file) && fs.statSync(file).size > 0) found.push([fs.statSync(file).mtimeMs, file]);
            }
        }
    }
    found.sort((a, b) => b[0] - a[0]);
    return found.length ? found[0][1] : null;
}

function readReport(file) {
    let text;
    try {
        text = fs.readFileSync(file, "utf8");
    } catch (e) {
        fail("cannot read " + file + ": " + e.message);
    }
    const lines = text.split("\n");
    const start = text.trimStart().startsWith("{") ? 0 : lines.findIndex((l) => l.trim() === "{");
    if (start < 0) fail(file + " holds no report (no line that is only \"{\")");
    try {
        const report = JSON.parse(lines.slice(start).join("\n"));
        if (!Array.isArray(report.results)) throw new Error("no results array");
        return report;
    } catch (e) {
        fail(file + " is not a selftest.report: " + e.message);
    }
}

const state = (r) => (r.skipped ? "SKIP" : r.pass === false ? "FAIL" : "PASS");
const ms = (n) => String(Math.round(n)).padStart(8);
const share = (n, total) => (total > 0 ? ((100 * n) / total).toFixed(1) : "0.0").padStart(5) + "%";

function totals(results, keyOf) {
    const map = new Map();
    for (const r of results) {
        const key = keyOf(r);
        const t = map.get(key) || { key, count: 0, sum: 0, max: 0, fail: 0, skip: 0 };
        t.count++;
        t.sum += r.ms || 0;
        t.max = Math.max(t.max, r.ms || 0);
        if (state(r) === "FAIL") t.fail++;
        if (state(r) === "SKIP") t.skip++;
        map.set(key, t);
    }
    return [...map.values()].sort((a, b) => b.sum - a.sum);
}

function row(t, sum) {
    return ms(t.sum) + " ms " + share(t.sum, sum) + String(t.count).padStart(6) + " tests  max " + ms(t.max).trim().padStart(7) + " ms" + (t.fail ? "  FAIL " + t.fail : "") + (t.skip ? "  SKIP " + t.skip : "") + "  " + t.key;
}

function main() {
    const { file: given, top } = parseArgs(process.argv.slice(2));
    const file = given || newestReport();
    if (!file) fail("no selftest.report under runtime/log/*/threads/*.tester/ — pass a file\n" + USAGE);
    const report = readReport(file);
    const results = report.results;
    const sum = results.reduce((n, r) => n + (r.ms || 0), 0);
    const threadOf = (r) => r.thread || "(unattributed)";
    const moduleOf = (r) => String(r.test).split("/")[0];

    console.log("selftest profile of " + file);
    console.log("when " + (report.when || "?") + "; total " + report.total + ", failed " + report.failed + ", skipped " + report.skipped + "; Σ test ms " + Math.round(sum));
    if (Array.isArray(report.suites) && report.suites.length) {
        // `wallMs` is the whole run's wall time when the tester ran lanes side by side (lanes: 2);
        // an older report has only the per-thread times, which then ran one after another.
        const laned = Number.isFinite(report.wallMs);
        const wall = laned ? report.wallMs : report.suites.reduce((n, s) => n + (s.ms || 0), 0);
        const how = laned ? "lanes " + report.lanes : "threads one after another";
        console.log("suite wall time " + Math.round(wall) + " ms (" + how + "; Σ test ms / wall = " + (wall > 0 ? (sum / wall).toFixed(2) : "?") + ")");
    }

    console.log("\nslowest " + top + " tests (ms, state, thread, test):");
    for (const r of [...results].sort((a, b) => (b.ms || 0) - (a.ms || 0)).slice(0, top)) console.log(ms(r.ms || 0) + " ms  " + state(r) + "  " + threadOf(r).padEnd(14) + " " + r.test);

    const modules = totals(results, moduleOf);
    console.log("\nslowest " + top + " modules (Σ ms, share, tests, slowest test):");
    for (const t of modules.slice(0, top)) console.log(row(t, sum));

    const suiteMs = new Map((report.suites || []).map((s) => [s.thread, s.ms]));
    console.log("\ntotals per thread (Σ ms, share, tests, slowest test; wall = the thread's suite time):");
    for (const t of totals(results, threadOf)) console.log(row(t, sum) + (suiteMs.has(t.key) ? "  wall " + Math.round(suiteMs.get(t.key)) + " ms" : ""));

    console.log("\ntotals per module (" + modules.length + "):");
    for (const t of modules) console.log(row(t, sum));
}

main();
