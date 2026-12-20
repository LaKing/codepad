// @DOC Helper of the observation selftests: runs registered tests or given bodies under an observation in a registry of its own, reads the stream and compares it with the static graph in a child process.
/* global ß */
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

// Below the test deadline (180 s), so a slow static analysis is a named failure and not a timeout.
const REPORT_TIMEOUT_MS = 150000;
const tooling = (name) => import(pathToFileURL(path.join(ß.CWD, "@boilerplate/tooling", name)).href);

// An observation inside an observed run is refused, so these tests name that as their skip reason.
export const observedOutside = () => (ß.selftest.observer.active === null ? null : ß.selftest.skip("the run that holds this test is observed itself"));

// `tests`: entries of ß.selftest.tests or of the same form. Answers the results, the stream and its records.
export async function observed(tests, options = {}) {
    const { readObservations } = await tooling("selftest-observation.mjs");
    const registry = ß.selftest.isolated();
    for (const test of tests) registry.register(test);
    let text = "";
    const results = await registry.run({ observe: { onRecord: (line) => (text += JSON.stringify(line) + "\n"), ...options } });
    const failed = results.filter(({ pass }) => !pass);
    if (failed.length > 0) throw new Error("the observed run failed: " + failed.map(({ test, error }) => test + ": " + error).join("; "));
    const stream = readObservations(text);
    if (!stream.final) throw new Error("the stream is not final: " + stream.reason);
    return { results, text, records: stream.records };
}

export async function inScratch(use) {
    mkdirSync(ß.RUNTIME.temporary, { recursive: true });
    const scratch = mkdtempSync(path.join(ß.RUNTIME.temporary, "observation-"));
    try {
        return await use(scratch);
    } finally {
        rmSync(scratch, { recursive: true, force: true });
    }
}

// @boilerplate/tooling/selftest-observation-report.mjs on the tree of this thread, off its event loop.
export const reportOf = (text) =>
    inScratch(async (scratch) => {
        const file = path.join(scratch, "observation.jsonl");
        writeFileSync(file, text);
        const args = ["--expose-internals", "@boilerplate/tooling/selftest-observation-report.mjs", "--observation=" + file];
        const { stdout } = await promisify(execFile)(process.execPath, args, { cwd: ß.CWD, timeout: REPORT_TIMEOUT_MS, maxBuffer: 256 * 1024 * 1024 });
        return JSON.parse(stdout);
    });

// The parts of a note in the order of their weight, each whole: the runner cuts a longer note at NOTE_MAX in the middle of a word.
const NOTE_MAX = 500;
const LEFT_OUT = "; … more in the report";
export function noteOf(parts) {
    const fits = (count) => parts.slice(0, count).join("; ").length <= NOTE_MAX - (count < parts.length ? LEFT_OUT.length : 0);
    const count = parts.findLastIndex((part, i) => fits(i + 1)) + 1;
    return ß.selftest.note(parts.slice(0, count).join("; ") + (count < parts.length ? LEFT_OUT : ""));
}
// "@x-modules/m/run/a.mjs:12" → "m/run/a.mjs:12": module names are unique, and a note is short.
export const brief = (source) => source.replaceAll(/@?[\w.@-]+-(?:modules|loaders|general)\//g, "");

// The calls that belong to no test, from the report: how many, on which tests, and the one with the largest static selection.
export function nobodys({ unattributed: { calls, tests }, summary }) {
    const [first] = calls;
    const widest =
        first === undefined ? "" : ", widest " + brief(first.target) + " (" + first.code + ", " + first.count + "×) → " + (first.expansion.tests ?? "unknown") + " tests";
    const most = tests.length === 0 ? "" : ", most on " + tests[0].key + " (" + tests[0].calls + ")";
    return (
        "unattributed calls " +
        summary.unattributedCalls +
        " on " +
        summary.unattributedTests +
        " tests, " +
        summary.unattributedUnknownTargets +
        " without a known target" +
        widest +
        most
    );
}

// What the static analysis of this revision did not give, so that a note never reads as "no open edge".
export const coverageOf = ({ missingCoverage }) => "missing coverage: " + ([...new Set(missingCoverage.map(({ detail }) => detail))].join(" ") || "none");

// How many of the records have each of the two codes that only a live thread can show the frequency of, and what was open.
export function frequencies(records) {
    const holding = (code) => records.filter(({ gaps, taints }) => [...gaps, ...taints].some((entry) => entry.code === code)).length;
    const open = {};
    for (const { taints } of records)
        for (const [type, count] of Object.entries(taints.find(({ code }) => code === "outstanding-work")?.open ?? {})) open[type] = (open[type] ?? 0) + count;
    const types = Object.entries(open).map(([type, count]) => type + " " + count);
    return (
        "foreign-listener " +
        holding("foreign-listener") +
        "/" +
        records.length +
        ", outstanding-work " +
        holding("outstanding-work") +
        "/" +
        records.length +
        (types.length > 0 ? " (" + types.join(", ") + ")" : "")
    );
}
