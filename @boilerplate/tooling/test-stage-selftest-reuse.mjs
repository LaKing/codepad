#!/usr/bin/env node
// @DOC Offline regression of stage-module-selftest.sh --results on a fake instance: a second drive reuses the first one's results, and each doubt runs the module.
//
// Usage: node @boilerplate/tooling/test-stage-selftest-reuse.mjs <empty scratch dir>
// The fake threads `worker` and `admin` answer the driver's snippets and `selftest` from fixture/<thread>.json: [{ key, fail?, heavy?, guard? }].
// Prints `stage-selftest-reuse checks passed` on success. Driven by selftest-cli/selftest@worker/module-results-offline.mjs.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const scratch = process.argv[2];
if (!scratch) throw new Error("usage: test-stage-selftest-reuse.mjs <empty scratch dir>");
// The driver runs from a candidate tree, which has no node_modules and so no acorn package.
const SOURCE = path.join(import.meta.dirname, "../..");
const TOOLING = path.join(scratch, "candidate/@boilerplate/tooling");
fs.cpSync(import.meta.dirname, TOOLING, { recursive: true, filter: (file) => path.basename(file) !== "node_modules" });
fs.cpSync(path.join(SOURCE, "@system-modules/namespace-scan/include"), path.join(scratch, "candidate/@system-modules/namespace-scan/include"), { recursive: true });
const instance = path.join(scratch, "instance");
const calls = path.join(scratch, "calls.log");
const stored = path.join(scratch, "stored.json");
const write = (file, text, mode) => {
    fs.mkdirSync(path.dirname(path.join(instance, file)), { recursive: true });
    fs.writeFileSync(path.join(instance, file), text, { mode });
};
const fixture = (thread, tests) => write("fixture/" + thread + ".json", JSON.stringify(tests));

const STUB = `#!${process.execPath}
const fs = require("node:fs");
const thread = __filename.split(".").pop();
const tests = JSON.parse(fs.readFileSync(${JSON.stringify(instance)} + "/fixture/" + thread + ".json"));
const mode = fs.readFileSync(${JSON.stringify(instance)} + "/fixture/mode", "utf8");
const args = process.argv.slice(2);
const done = (lines, code = 0) => { console.log(lines.concat(code ? "... FAILED" : "... DONE").join("\\n")); process.exit(code); };
if (args[0] === "eval") done([args[1].includes("function prepare(") ? '{"prepared":true}' : JSON.stringify({ identity: thread, mode: mode || null, task: false, features: ["filters", "list", "skip-heavy", "first", "progress", "tree-wide", "cancel"], running: false, inFlight: [] })]);
if (args.includes("--list")) done(tests.map((t) => (t.heavy ? "SKIP " + t.key + " — heavy" : "RUN " + t.key + (t.guard ? " (tree-wide)" : ""))).concat(thread + ": listed"));
const keys = args.slice(1).filter((a) => !a.startsWith("--"));
fs.appendFileSync(${JSON.stringify(calls)}, thread + " " + (keys.join(" ") || "-") + "\\n");
const held = tests.filter((t) => keys.some((k) => t.key.includes(k)) || t.guard);
const lines = held.map((t) => (t.heavy ? "SKIP " + t.key + " — heavy (0ms)" : (t.fail ? "FAIL " + t.key + " — broken" : "PASS " + t.key) + " (40ms)"));
const progress = args.find((a) => a.startsWith("--progress="));
if (progress) fs.appendFileSync(progress.slice(11), lines.map((l) => l + "\\n").join(""));
const guards = held.filter((t) => t.guard).map((t) => t.key);
const failed = held.filter((t) => t.fail).length;
done(lines.concat(thread + ": " + held.length + " tests, " + failed + " failed" + (guards.length ? "; tree-wide: " + guards.join(" ") : "")), failed ? 1 : 0);
`;
write("@boilerplate/thread.mjs", "export {};\n");
write("@boilerplate/core/kernel.mjs", "export {};\n");
write("@boilerplate/tooling/stage-node-env.sh", "export NODE_BIN=" + JSON.stringify(process.execPath) + "\n");
write("app-modules/alpha/module.mjs", "export default function () {}\n");
write("app-modules/beta/module.mjs", "export default function () {\n    this.ingress(ß.module.alpha);\n}\n");
write("app-modules/gamma/module.mjs", "export default function () {}\n");
write("fixture/mode", "development");
for (const thread of ["worker", "admin"]) write("runtime/processes/cli/T." + thread, STUB, 0o755);
const WORKER = [{ key: "alpha/one" }, { key: "alpha/slow", heavy: true }, { key: "beta/two" }, { key: "gamma/three" }, { key: "guards/tree", guard: true }];
fixture("worker", WORKER);
fixture("admin", [{ key: "alpha/one" }]);

const MODULES = ["app-modules/alpha", "app-modules/beta", "app-modules/gamma"];
function drive(...args) {
    fs.writeFileSync(calls, "");
    const { stdout, stderr, status } = spawnSync("bash", [path.join(TOOLING, "stage-module-selftest.sh"), instance, "T", ...args], { encoding: "utf8", env: { ...process.env, STAGE_SELFTEST_TIMES: "1 5 1 10" } });
    const section = (name) => {
        const at = stdout.lastIndexOf("== " + instance + "/runtime/" + name + "\n");
        return at < 0 ? undefined : JSON.parse(stdout.slice(stdout.indexOf("\n", at) + 1).split("\n")[0]);
    };
    const report = section("selftest.report");
    const set = section("module.testresults");
    const asked = fs.readFileSync(calls, "utf8").trim().split("\n");
    return { status, report, set, asked, text: stdout + stderr, reused: (report ?? []).filter((e) => e.reused).map((e) => e.test).sort() };
}
const withStored = (...modules) => drive("--results=" + stored, ...(modules.length ? modules : MODULES));
const recorded = (run) => Object.keys(run.set?.records ?? {}).sort();

const plain = drive(...MODULES);
assert.equal(plain.status, 0, plain.text);
assert.equal(plain.set, undefined, "without --results the output has no such section");

// The first drive has no stored results: everything runs and is recorded.
const first = withStored();
assert.equal(first.status, 0, first.text);
assert.deepEqual(first.reused, []);
assert.deepEqual(recorded(first), MODULES);
assert.deepEqual(first.set.records["app-modules/alpha"].tests, { "alpha/one": { result: "pass", threads: ["admin", "worker"], ms: 80 } }, "a heavy skip is no pass");
fs.writeFileSync(stored, JSON.stringify(first.set));

// The second one runs only the tree-wide guards.
const second = withStored();
assert.equal(second.status, 0, second.text);
assert.deepEqual(second.reused, ["alpha/one", "beta/two", "gamma/three"]);
assert.deepEqual(second.asked.sort(), ["admin -", "worker -"]);
assert.deepEqual(recorded(second), [], "a reused result is no new proof");
const entry = second.report.find((e) => e.test === "alpha/one");
assert.deepEqual([entry.skipped, entry.ms, entry.reused], [true, 0, { verifiedAt: first.set.records["app-modules/alpha"].verifiedAt, ms: 80 }]);
assert.ok(second.report.some((e) => e.test === "guards/tree" && !e.skipped), "the guard ran");

const runs = (what, change, undo, expected) => {
    change();
    const run = withStored();
    undo();
    assert.deepEqual(run.reused, expected, what + "\n" + run.text);
    return run;
};
const file = (name, text, before) => [() => write(name, text), () => (before === undefined ? fs.rmSync(path.join(instance, name)) : write(name, before))];
runs("a changed module runs with its direct dependent", ...file("app-modules/alpha/run/x.mjs", "export default 1;\n"), ["gamma/three"]);
runs("a changed test runs its own module", ...file("app-modules/alpha/selftest@worker/x.mjs", "export default 1;\n"), ["beta/two", "gamma/three"]);
runs("a changed core runs all", ...file("@boilerplate/core/kernel.mjs", "export const a = 1;\n", "export {};\n"), []);
runs("the other mode runs all", ...file("fixture/mode", "production", "development"), []);
runs("an unknown mode runs all", ...file("fixture/mode", "", "development"), []);
runs("a file that cannot be parsed runs all", ...file("app-modules/gamma/run/x.mjs", "export default (\n"), []);
const more = runs("a test that the stored run did not have", () => fixture("worker", [...WORKER, { key: "gamma/four" }]), () => fixture("worker", WORKER), ["alpha/one", "beta/two"]);
assert.deepEqual(Object.keys(more.set.records["app-modules/gamma"].tests), ["gamma/four", "gamma/three"]);

// A failure on one of two threads gives no record, and the next drive does not reuse an older one.
fs.renameSync(stored, stored + ".kept");
fixture("admin", [{ key: "alpha/one", fail: true }]);
const red = withStored();
assert.equal(red.status, 1);
assert.deepEqual([recorded(red), red.set.failed], [["app-modules/beta", "app-modules/gamma"], { "app-modules/alpha": "failed: alpha/one" }]);
fs.renameSync(stored + ".kept", stored);
fixture("admin", [{ key: "alpha/one" }]);
assert.deepEqual(withStored().reused, ["beta/two", "gamma/three"], "the previous drive's failure runs again");
assert.deepEqual(withStored().reused, ["alpha/one", "beta/two", "gamma/three"], "and is reused after a pass");

fs.writeFileSync(stored, "{ damaged");
const damaged = withStored();
assert.deepEqual(damaged.reused, []);
assert.match(damaged.text, /stored results not used: /);
assert.deepEqual(recorded(damaged), MODULES, "a damaged file does not stop new records");
assert.equal(drive("--results=" + stored, "--all").status, 2, "--results needs filters");

// Only verify-restart.sh writes the proof that permits a release, after the whole suite. A drive that reused results never does.
const proofs = fs.readdirSync(instance, { recursive: true }).filter((name) => path.basename(name).startsWith("tested-release.sha256"));
assert.deepEqual(proofs, [], "a drive with stored results wrote a release proof");
console.log("stage-selftest-reuse checks passed");
