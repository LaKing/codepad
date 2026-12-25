// @DOC Builds stage-module-selftest.sh's selftest report (the JSON array devpanel reads) from the collected CLI lines, and records the failures that no pass has resolved for the next drive.
//
// Usage (stage-module-selftest.sh only): node stage-selftest-report.mjs <lines-file> <failed-state-file> --root=<instance> [--summary=<file>] [--basis=<file> --records=<file>] <filter>...
//   <lines-file>   one `<thread>\t<CLI output line>` per line, every thread's selftest output of this drive
//   <failed-state> rewritten with one `<thread>\t<test>` per failed test (empty when there is none). With filters it also keeps
//                  what the file named before and this drive did not resolve: a module stays in it until it passes. The next drive
//                  that selects such a module orders its threads first, passes the keys as --first and reuses no stored result of it
//   --root         the tree of the instance that ran the tests: its module folders name the owner of each test. This script's own
//                  tree is only the candidate: for a framework candidate it has no application module
//   --summary      a file this writes the tree-wide guards' lines into (filter mode): which guards ran outside the
//                  filters with their time (and whether that passes the budget), and the hint for a failed guard; the script prints it before the report
//   --basis        what stage-selftest-reuse.mjs compared (content, run mode, required tests); --records gets the
//                  `module-testresults-set/v1` this drive proves (module-results.mjs recordsOf)
//   <filter>       the drive's filters as given (`<collection>/<module>`, `core`, `.`)
//
// Prints the JSON array to stdout. Each entry is { test, module?, error?, skipped?, selfSkipped?, reason?, note?, ms?, thread?, treeWide?, reused? }:
// devpanel's baseline-failures.mjs reads `test`, `error`/`stack` (FAIL), `skipped` (SKIP) and walks the rest, so `ms`,
// `thread`, `reason` and `treeWide` are extra fields it ignores. A filter no line names a test of is one entry saying
// so, never absent. `treeWide` marks a guard its thread's summary line named (`; tree-wide: <keys>`, CLI --tree-wide).
// `module` is the `<collection>/<module>` that registered the test: the first segment of a key is the name of its module, and a
// module name is unique in a tree (check-module-names.mjs). An entry of a whole thread or suite (`worker/(suite)`) has none, and
// so has a test whose module name the tree does not have or has twice: a guessed owner could store a pass for the wrong module.
// `selfSkipped` marks a skip that the test itself returned (ß.selftest.skip), as the thread's own line names it; every other
// skip is a test that the runner did not run.
// `reused: { verifiedAt, ms }` marks a skip whose stored result is valid (--results), with the time of the stored run.
import fs from "node:fs";
import path from "node:path";
import { COLLECTION_RE } from "../../@system-modules/namespace-scan/include/moduleTree.mjs";
import { recordsOf } from "./module-results.mjs";

const LINE = /^(PASS|FAIL|SKIP) (\S+)(?: — (.*?))?(?: \((\d+)ms\))?\s*$/;
const REUSED = /^reused: passed on the same content at (\S+) in (\d+) ms$/;
const GUARDS = /^\S+: \d+ tests, \d+ failed; tree-wide: (.+)$/;
const SELF_SKIPPED = /^\S+: skipped by the test itself: (.+)$/;
// The time the guards pulled into a drive that selects none of their modules may take together
// (@boilerplate-loaders/selftest/module.md, `ownDriveOnly`). Over it the drive says so; never a failure, since a
// drive's per-test times vary with what runs beside them.
const GUARD_BUDGET_MS = 20000;

const args = process.argv.slice(2);
const summaryArg = args.find((a) => a.startsWith("--summary="));
const fileOf = (name) => args.find((a) => a.startsWith("--" + name + "="))?.slice(name.length + 3);
const [linesFile, stateFile, ...filters] = args.filter((a) => !/^--(root|summary|basis|records)=/.test(a));
const root = fileOf("root");
if (!linesFile || !stateFile || !root) {
    console.error("usage: node stage-selftest-report.mjs <lines-file> <failed-state-file> --root=<instance> [--summary=<file>] <filter>...");
    process.exit(2);
}

// The collections and modules that module-content.mjs reads, so that both know the same names as ambiguous.
const directories = (dir) => fs.readdirSync(dir).filter((name) => fs.statSync(path.join(dir, name), { throwIfNoEntry: false })?.isDirectory());
const moduleOf = new Map();
for (const collection of directories(root).filter((name) => COLLECTION_RE.test(name)))
    for (const name of directories(path.join(root, collection))) moduleOf.set(name, moduleOf.has(name) ? undefined : collection + "/" + name);

const out = [];
const guards = new Set(); // `<thread>\t<key>` of every tree-wide guard a thread held
const selfSkipped = new Set(); // `<thread>\t<key>` of every test that skipped itself
for (const raw of fs.readFileSync(linesFile, "utf8").split("\n")) {
    const tab = raw.indexOf("\t");
    if (tab < 0) continue;
    const thread = raw.slice(0, tab);
    const held = raw.slice(tab + 1).match(GUARDS);
    if (held) for (const key of held[1].split(" ").filter(Boolean)) guards.add(thread + "\t" + key);
    const own = raw.slice(tab + 1).match(SELF_SKIPPED);
    if (own) for (const key of own[1].split(" ")) selfSkipped.add(thread + "\t" + key);
    const m = raw.slice(tab + 1).match(LINE);
    if (!m) continue;
    const entry = { test: m[2] };
    const module = /\/\([a-z-]+\)$/.test(m[2]) ? undefined : moduleOf.get(m[2].split("/")[0]);
    if (module) entry.module = module;
    if (m[1] === "FAIL") entry.error = m[3] || "failed";
    if (m[1] === "SKIP") {
        entry.skipped = true;
        if (m[3]) entry.reason = m[3];
        const reused = thread === "-" && m[3]?.match(REUSED);
        if (reused) entry.reused = { verifiedAt: reused[1], ms: Number(reused[2]) };
    }
    if (m[1] === "PASS" && m[3]) entry.note = m[3];
    if (m[4] !== undefined) entry.ms = Number(m[4]);
    if (thread !== "-") entry.thread = thread;
    out.push(entry);
}
for (const e of out) {
    const id = (e.thread ?? "-") + "\t" + e.test;
    if (guards.has(id)) e.treeWide = true;
    if (e.skipped && selfSkipped.has(id)) e.selfSkipped = true;
}

const basis = fileOf("basis") && fs.existsSync(fileOf("basis")) ? JSON.parse(fs.readFileSync(fileOf("basis"), "utf8")) : null;
const has = (map, e) => Boolean(basis?.[map]?.[e.module]?.[e.test]?.includes(e.thread));
// The caller takes a skipped tree-wide test as one that this drive had to run. A heavy guard, which each filter drive leaves
// out, is thus not marked.
for (const e of out) if (e.skipped && e.treeWide && has("held", e) && !has("guards", e) && !has("required", e)) delete e.treeWide;

// `<module>/`, the substring stage-module-selftest.sh sends for a filter.
const modules = filters.filter((f) => f !== "core" && f !== ".").map((f) => path.basename(f) + "/");
for (const filter of filters) {
    if (filter === "core" || filter === ".") continue;
    const name = path.basename(filter);
    if (out.some((e) => e.test.includes(name + "/"))) continue;
    out.push({ test: name + "/no-selftests", module: filter, note: "no selftest registered for " + filter + " on any thread; lint ran, the daily full verification covers it" });
}

// What an operator reads to tell a guard's red inherited from the committed tree from one the change caused: the
// failure entry keeps the guard's own message, which names the file; the hint says to compare it with the changes.
if (summaryArg) {
    const outside = out.filter((e) => e.treeWide && !modules.some((name) => e.test.includes(name)));
    const ms = outside.reduce((sum, e) => sum + (e.ms ?? 0), 0);
    const lines = [];
    const named = outside.map((e) => e.test + " (" + (e.thread ?? "-") + ")").join(", ");
    const budget = " — over the " + GUARD_BUDGET_MS / 1000 + " s budget of tree-wide guards in a foreign drive (ownDriveOnly, @boilerplate-loaders/selftest/module.md)";
    const over = ms > GUARD_BUDGET_MS ? budget : "";
    if (guards.size > 0) lines.push("tree-wide guards outside the filters: " + outside.length + " (" + ms + " ms): " + named + over);
    const red = out.filter((e) => e.treeWide && e.error).map((e) => e.test);
    const why = " — it scans the whole tree, so the failure may be inherited from the committed tree: compare the file it names with this drive's changed paths";
    if (red.length > 0) lines.push("tree-wide guard failed: " + red.join(", ") + why);
    fs.writeFileSync(summaryArg.slice("--summary=".length), lines.length ? lines.join("\n") + "\n" : "");
}

// Written only when the drive compared stored results; without a basis the caller gets no file and stores nothing.
// Pitfall: devpanel refuses the whole file for a field that it does not know, and then stores no record of the drive. So a module
// whose test skipped itself is only left out of the file, and the summary says why.
if (basis) {
    const { skipped, ...set } = recordsOf({ ...basis, entries: out, verifiedAt: new Date().toISOString() });
    fs.writeFileSync(fileOf("records"), JSON.stringify(set) + "\n");
    const open = Object.entries(skipped).map(([module, why]) => "no stored result for " + module + ": " + why + "\n");
    if (summaryArg) fs.appendFileSync(summaryArg.slice("--summary=".length), open.join(""));
}

// A stored pass of the same content must not replace a run after a failure. So a line of an earlier drive goes only when its
// test passes on its thread, or when the test list of its thread (--basis) no longer has the test. A test that became heavy is still in that list. A thread
// that started after the lists were read has none, and a test in this report exists. A drive that does
// not select the module, a missing result and a deliberate skip (ß.selftest.skip) resolve nothing. A test that skipped itself without
// an earlier failure of its module needs no line: the module ran because no stored result is valid.
const moduleOfKey = (key) => key.slice(0, key.indexOf("/"));
const keyOf = (line) => line.slice(line.indexOf("\t") + 1);
const lineOf = (e) => (e.thread ?? "-") + "\t" + e.test;
const isSuite = (key) => /(^|\/)\([a-z-]+\)$/.test(key); // an entry of a whole thread, such as worker/(incomplete)
const before =
    filters.length && fs.existsSync(stateFile)
        ? fs
              .readFileSync(stateFile, "utf8")
              .split("\n")
              .filter((line) => line && !isSuite(keyOf(line)))
        : [];
const open = new Set(before.map((line) => moduleOfKey(keyOf(line))));
const passed = new Set(out.filter((e) => !e.error && !e.skipped).map(lineOf));
const held = new Map(Object.entries(basis?.held ?? {}).map(([module, tests]) => [path.basename(module), tests]));
const reported = new Set(out.map(lineOf));
const isGone = (line) => {
    const [thread, key] = line.split("\t");
    const tests = held.get(moduleOfKey(key));
    return Boolean(tests) && basis.listed.includes(thread) && !tests[key]?.includes(thread) && !reported.has(line);
};
const kept = before.filter((line) => !passed.has(line) && !isGone(line));
const failed = [...out.filter((e) => e.error || (e.selfSkipped && open.has(moduleOfKey(e.test)))).map(lineOf), ...kept];
fs.writeFileSync(stateFile, failed.length ? [...new Set(failed)].join("\n") + "\n" : "");
process.stdout.write(JSON.stringify(out) + "\n");
