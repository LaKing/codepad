#!/usr/bin/env node
// @DOC Offline regression of stage-module-selftest.sh --results on a fake instance: a second drive reuses the first one's results, and each doubt runs the module.
//
// Usage: node @boilerplate/tooling/test-stage-selftest-reuse.mjs <empty scratch dir>
// The fake threads `worker` and `admin` answer the driver's snippets and `selftest` from fixture/<thread>.json: [{ key, fail?, heavy?, guard?,
// own?, notRun?, missing?, crash? }]. `own`: the reason of a skip that the test returned; `notRun`: the reason of a skip by the runner;
// `missing`: in the list, without a result; `crash`: the thread ends there, without the rest of its reply. That the real CLI
// writes the line about such skips is a case of test-stage-selftest-replies.mjs (selfSkips).
// Prints `stage-selftest-reuse checks passed` on success. Driven by selftest-cli/selftest@worker/module-results-offline.mjs.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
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
if (args.some((a) => a.startsWith("--cancel="))) done(["cancelled"]);
const keys = args.slice(1).filter((a) => !a.startsWith("--"));
fs.appendFileSync(${JSON.stringify(calls)}, thread + " " + (keys.join(" ") || "-") + "\\n");
const asked = tests.filter((t) => keys.some((k) => t.key.includes(k)) || t.guard);
const crash = asked.findIndex((t) => t.crash);
const held = asked.slice(0, crash < 0 ? undefined : crash).filter((t) => !t.missing);
const skip = (t) => (t.heavy ? "heavy" : t.own ?? t.notRun);
const lines = held.map((t) => (skip(t) !== undefined ? "SKIP " + t.key + (skip(t) && " — " + skip(t)) + " (0ms)" : (t.fail ? "FAIL " + t.key + " — broken" : "PASS " + t.key) + " (40ms)"));
const progress = args.find((a) => a.startsWith("--progress="));
if (progress) fs.appendFileSync(progress.slice(11), lines.map((l) => l + "\\n").join(""));
if (crash >= 0) { console.log(lines.concat("Segmentation fault").join("\\n")); process.exit(139); }
const own = held.filter((t) => t.own !== undefined).map((t) => t.key);
if (own.length) lines.push(thread + ": skipped by the test itself: " + own.join(" "));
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
// The driver's own tree has no app-modules: the owner comes from the instance.
assert.deepEqual([...new Set(first.report.filter((e) => /^(alpha|beta|gamma)\//.test(e.test)).map((e) => e.module))].sort(), MODULES);
assert.equal(first.report.find((e) => e.test === "guards/tree").module, undefined, "a name that the instance does not have");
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

// A filter is a substring of a key: the filter of a module that runs can select the tests of one whose stored result is valid.
write("app-modules/pre-delta/module.mjs", "export default function () {}\n");
write("app-modules/delta/module.mjs", "export default function () {}\n");
fixture("worker", [...WORKER, { key: "pre-delta/five" }, { key: "delta/six" }]);
const NESTED = [...MODULES, "app-modules/pre-delta", "app-modules/delta"];
const nested = withStored(...NESTED);
const before = fs.readFileSync(stored);
fs.writeFileSync(stored, JSON.stringify(nested.set.records["app-modules/pre-delta"] ? { ...nested.set, records: { ...JSON.parse(before).records, ...nested.set.records } } : null));
assert.deepEqual(withStored(...NESTED).reused, ["alpha/one", "beta/two", "delta/six", "gamma/three", "pre-delta/five"], "both have valid results");
write("app-modules/delta/run/x.mjs", "export default 1;\n");
const overlap = withStored(...NESTED);
assert.deepEqual(overlap.reused, ["alpha/one", "beta/two", "gamma/three"], overlap.text);
assert.deepEqual(recorded(overlap), ["app-modules/delta", "app-modules/pre-delta"], "each of its tests is stated once, as run");
assert.equal(overlap.report.filter((e) => e.test === "pre-delta/five").length, 1);
assert.ok(overlap.text.includes("runs app-modules/pre-delta: the filter delta/ also selects its tests\n"), overlap.text);
fs.writeFileSync(stored, before);
fixture("worker", WORKER);
for (const name of ["pre-delta", "delta"]) fs.rmSync(path.join(instance, "app-modules", name), { recursive: true });

// Two modules of one name: the report names no owner, and neither a stored nor a new pass counts for one of them.
write("aaa-modules/gamma/module.mjs", "export default function () {}\n");
const twins = withStored();
assert.deepEqual([twins.status, twins.reused, recorded(twins), twins.set.failed], [0, ["alpha/one", "beta/two"], [], {}], twins.text);
assert.equal(twins.report.find((e) => e.test === "gamma/three").module, undefined);
assert.ok(twins.text.includes("no stored result for app-modules/gamma: another module of the tree has the same name\n"), twins.text);
fs.rmSync(path.join(instance, "aaa-modules"), { recursive: true });

// A record from an instance that has the test on worker only: the pass there is none for admin.
const narrow = JSON.parse(fs.readFileSync(stored, "utf8"));
narrow.records["app-modules/alpha"].tests["alpha/one"].threads = ["worker"];
fs.writeFileSync(stored, JSON.stringify(narrow));
const wider = withStored();
assert.deepEqual(wider.reused, ["beta/two", "gamma/three"], wider.text);
assert.ok(wider.text.includes("runs app-modules/alpha: no stored pass for alpha/one on admin\n"), wider.text);
assert.deepEqual(wider.set.records["app-modules/alpha"].tests["alpha/one"].threads, ["admin", "worker"]);
fs.writeFileSync(stored, JSON.stringify(first.set));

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

// A failure, then a deliberate skip on the same content: the older record is still valid, and no drive may reuse it before a pass.
const REASON = "real data present (2 price item(s))";
fixture("worker", [{ key: "alpha/one", fail: true }, ...WORKER.slice(1)]);
assert.equal(drive("app-modules/alpha").status, 1);
fixture("worker", [{ key: "alpha/one", own: REASON }, ...WORKER.slice(1)]);
const FAILED = path.join(instance, "runtime/modules-tier/selftest-failed.tsv");
const runsAlpha = (what) => {
    const after = withStored();
    assert.deepEqual([after.status, after.reused, recorded(after), after.set.failed], [0, ["beta/two", "gamma/three"], [], {}], "after " + what + ": " + after.text);
    assert.equal(fs.readFileSync(FAILED, "utf8"), "worker\talpha/one\n", "after " + what);
};
runsAlpha("the failure");
assert.deepEqual(withStored("app-modules/beta").reused, ["beta/two"], "a drive that does not select alpha");
runsAlpha("the skip and the drive of another module");
// The pass on admin does not resolve the failure on worker, which gives no result here.
fixture("worker", [{ key: "alpha/one", missing: true }, ...WORKER.slice(1)]);
assert.deepEqual(withStored("app-modules/alpha").set.failed, { "app-modules/alpha": "did not run: alpha/one on worker" });
assert.equal(fs.readFileSync(FAILED, "utf8"), "worker\talpha/one\n", "a missing result resolves nothing");
fixture("worker", WORKER);
assert.deepEqual(recorded(withStored()), ["app-modules/alpha"], "a pass is recorded again");
assert.equal(fs.readFileSync(FAILED, "utf8"), "", "and resolves the failure");
fs.writeFileSync(FAILED, "worker\talpha/gone\nfox\talpha/one\n");
withStored("app-modules/alpha");
assert.equal(fs.readFileSync(FAILED, "utf8"), "fox\talpha/one\n", "a test that its thread no longer has leaves the file, one of a thread that is down does not");
fs.writeFileSync(FAILED, "");

// The report program alone: a thread that started after the lists were read, a heavy guard, and a name that a loaders collection has too.
const reportOf = ({ lines, basis, failed = "" }) => {
    const file = (name, text) => {
        fs.writeFileSync(path.join(scratch, name), text);
        return path.join(scratch, name);
    };
    const args = [file("lines", lines.join("\n") + "\n"), file("state", failed), "--root=" + instance, "--basis=" + file("basis", JSON.stringify(basis)), "--records=" + path.join(scratch, "set"), "app-modules/alpha"];
    const rows = JSON.parse(execFileSync(process.execPath, [path.join(TOOLING, "stage-selftest-report.mjs"), ...args], { encoding: "utf8" }));
    return { rows, set: JSON.parse(fs.readFileSync(path.join(scratch, "set"), "utf8")), state: fs.readFileSync(path.join(scratch, "state"), "utf8") };
};
const ALPHA_ONLY = "app-modules/alpha";
const content = JSON.parse(execFileSync(process.execPath, [path.join(TOOLING, "module-content.mjs"), instance], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
const onAdmin = { "alpha/x": ["admin"] };
const plan = { content, mode: "development", required: { [ALPHA_ONLY]: onAdmin }, guards: { [ALPHA_ONLY]: {} }, held: { [ALPHA_ONLY]: onAdmin }, listed: ["admin"] };
const PASSED = "admin\tPASS alpha/x (1ms)";
const RED = "worker\talpha/g\n";
for (const [what, ...rows] of [
    ["the runner's skip", "worker\tSKIP alpha/g — not run: run cancelled (0ms)"],
    ["its own skip", "worker\tSKIP alpha/g — no camera (0ms)", "worker\tworker: skipped by the test itself: alpha/g"],
    ["another test", "worker\tPASS alpha/y (1ms)"],
]) {
    const late = reportOf({ lines: [PASSED, ...rows], basis: plan, failed: RED });
    assert.deepEqual([late.set.records, late.set.failed, late.state], [{}, {}, RED], "a late thread, " + what);
}
const listedBoth = { ...plan, listed: ["admin", "worker"] };
assert.equal(reportOf({ lines: [PASSED, "worker\tPASS beta/two (1ms)"], basis: listedBoth, failed: RED }).state, "", "a listed thread no longer has the test");
const HEAVY = ["worker\tSKIP alpha/g — heavy (0ms)", "worker\tworker: 1 tests, 0 failed; tree-wide: alpha/g"];
const heavyGuard = reportOf({ lines: [PASSED, ...HEAVY], basis: { ...listedBoth, held: { [ALPHA_ONLY]: { ...onAdmin, "alpha/g": ["worker"] } } }, failed: RED });
assert.deepEqual([Object.keys(heavyGuard.set.records), heavyGuard.rows.some((e) => e.treeWide), heavyGuard.state], [[ALPHA_ONLY], false, RED], "a heavy guard is none that this drive had to run");
write("bbb-loaders/alpha/module.mjs", "export default function () {}\n");
assert.equal(reportOf({ lines: [PASSED], basis: plan }).rows[0].module, undefined, "the report knows the same collections as module-content.mjs");
fs.rmSync(path.join(instance, "bbb-loaders"), { recursive: true });

// A tree-wide guard of a selected module is in no record, but the module gives none without the guard's verdict, and no skip of
// the guard resolves its failure.
const GUARD = "gamma/guard";
const withGuard = (state) => fixture("worker", [...WORKER, { key: GUARD, guard: true, ...state }]);
withGuard({});
const guarded = withStored("app-modules/gamma");
assert.deepEqual([guarded.status, guarded.reused], [0, []], "a module with a guard is not reused: " + guarded.text);
assert.ok(guarded.text.includes("runs app-modules/gamma: each drive runs its tree-wide guard: " + GUARD), guarded.text);
assert.deepEqual(Object.keys(guarded.set.records["app-modules/gamma"].tests), ["gamma/three"]);
withGuard({ fail: true });
assert.deepEqual(withStored("app-modules/gamma").set.failed, { "app-modules/gamma": "failed: " + GUARD });
for (const [what, state, map] of [
    ["its own skip", { own: REASON }, "skipped"],
    ["a deadline", { notRun: "not run: gamma/zero exceeded its 5ms deadline earlier in this group" }, "failed"],
    ["a cancellation", { notRun: "not run: run cancelled (--cancel)" }, "failed"],
    ["no result", { missing: true }, "failed"],
]) {
    withGuard(state);
    const run = withStored("app-modules/gamma");
    assert.deepEqual(run.reused, [], what + " hides behind no stored result");
    assert.deepEqual([recorded(run), Object.keys(run.set.failed)], [[], map === "failed" ? ["app-modules/gamma"] : []], what + ": " + run.text);
    assert.equal(fs.readFileSync(FAILED, "utf8"), "worker\t" + GUARD + "\n", what + " resolves nothing");
}
withGuard({});
assert.deepEqual(recorded(withStored("app-modules/gamma")), ["app-modules/gamma"]);
assert.equal(fs.readFileSync(FAILED, "utf8"), "", "a pass of the guard does");
fs.writeFileSync(FAILED, "worker\t" + GUARD + "\n");
fixture("worker", [...WORKER, { key: GUARD, heavy: true }]);
withStored("app-modules/gamma");
assert.equal(fs.readFileSync(FAILED, "utf8"), "worker\t" + GUARD + "\n", "a guard that became heavy resolves nothing");
fixture("worker", WORKER);
withStored("app-modules/gamma");
assert.equal(fs.readFileSync(FAILED, "utf8"), "", "so does the plan of a thread that no longer has it");

// A test that skipped itself is no failure and no pass: no record, and the reason in the report and in the output. The older records of
// the modules are for another content of alpha, on which beta depends.
const older = JSON.parse(fs.readFileSync(stored, "utf8"));
const ALPHA = fs.readFileSync(path.join(instance, "app-modules/alpha/module.mjs"), "utf8");
write("app-modules/alpha/module.mjs", ALPHA + "// changed\n");
fixture("worker", [{ key: "alpha/one", own: REASON }, { key: "beta/two", own: REASON }, { key: "gamma/three" }]);
const own = withStored();
assert.equal(own.status, 0, own.text);
assert.deepEqual([own.reused, recorded(own), own.set.failed], [["gamma/three"], [], {}], own.text);
assert.deepEqual(Object.keys(own.set).sort(), ["failed", "records", "schema"], "the caller refuses a file with another field");
for (const [module, key] of [["alpha", "alpha/one"], ["beta", "beta/two"]])
    assert.ok(own.text.includes("\nno stored result for app-modules/" + module + ": skipped itself: " + key + " on worker (" + REASON + ")\n"), "a pass on admin does not hide the skip on worker: " + own.text);
const skip = own.report.find((e) => e.test === "alpha/one" && e.thread === "worker");
assert.deepEqual([skip.skipped, skip.selfSkipped, skip.reason, skip.error], [true, true, REASON, undefined]);
assert.ok(own.text.includes("SKIP beta/two — " + REASON), own.text);
// The caller keeps every older record that no new one replaces and `failed` does not name.
fs.writeFileSync(stored, JSON.stringify({ ...own.set, records: { ...older.records, ...own.set.records } }));
fixture("worker", WORKER);
assert.deepEqual(withStored().reused, ["gamma/three"], "the skipped modules run again, although their older records are kept");
fs.rmSync(stored);
write("app-modules/alpha/module.mjs", ALPHA);

// Every other test without a verdict still fails its module, whatever another thread says.
fixture("worker", [{ key: "alpha/one", own: REASON }, { key: "beta/two", own: "" }, { key: "gamma/three", notRun: "not run: gamma/zero exceeded its 5ms deadline earlier in this group" }]);
fixture("admin", [{ key: "alpha/one", fail: true }]);
const mixed = withStored();
assert.deepEqual([mixed.status, recorded(mixed)], [1, []], mixed.text);
assert.ok(!mixed.text.includes("no stored result for "), "a failed module is not named as skipped");
assert.deepEqual(mixed.set.failed, {
    "app-modules/alpha": "failed: alpha/one",
    "app-modules/beta": "did not run: beta/two on worker",
    "app-modules/gamma": "did not run: gamma/three on worker (not run: gamma/zero exceeded its 5ms deadline earlier in this group)",
});
fixture("worker", [{ key: "alpha/one" }, { key: "beta/two", missing: true }, { key: "gamma/three" }]);
fixture("admin", [{ key: "alpha/one", crash: true }]);
const crashed = withStored();
assert.deepEqual([crashed.status, recorded(crashed)], [1, ["app-modules/gamma"]], crashed.text);
assert.deepEqual(crashed.set.failed, { "app-modules/alpha": "did not run: alpha/one on admin", "app-modules/beta": "did not run: beta/two on worker" });
fixture("worker", WORKER);
fixture("admin", [{ key: "alpha/one" }]);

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
