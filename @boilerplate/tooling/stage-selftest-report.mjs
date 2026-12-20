// @DOC Builds stage-module-selftest.sh's selftest report (the JSON array devpanel reads) from the collected CLI lines, and records the drive's failed tests for the next drive.
//
// Usage (stage-module-selftest.sh only): node stage-selftest-report.mjs <lines-file> <failed-state-file> [--summary=<file>] [--basis=<file> --records=<file>] <filter>...
//   <lines-file>   one `<thread>\t<CLI output line>` per line, every thread's selftest output of this drive
//   <failed-state> rewritten with one `<thread>\t<test>` per failed test (empty when none failed); the next drive
//                  orders those threads first and passes the keys as --first
//   --summary      a file this writes the tree-wide guards' lines into (filter mode): which guards ran outside the
//                  filters with their time (and whether that passes the budget), and the hint for a failed guard; the script prints it before the report
//   --basis        what stage-selftest-reuse.mjs compared (content, run mode, required tests); --records gets the
//                  `module-testresults-set/v1` this drive proves (module-results.mjs recordsOf)
//   <filter>       the drive's filters as given (`<collection>/<module>`, `core`, `.`)
//
// Prints the JSON array to stdout. Each entry is { test, module?, error?, skipped?, reason?, note?, ms?, thread?, treeWide?, reused? }:
// devpanel's baseline-failures.mjs reads `test`, `error`/`stack` (FAIL), `skipped` (SKIP) and walks the rest, so `ms`,
// `thread`, `reason` and `treeWide` are extra fields it ignores. A filter no line names a test of is one entry saying
// so, never absent. `treeWide` marks a guard its thread's summary line named (`; tree-wide: <keys>`, CLI --tree-wide).
// `module` is the `<collection>/<module>` that registered the test: the first segment of a key is the name of its module, and a
// module name is unique in a tree (check-module-names.mjs). An entry of a whole thread or suite (`worker/(suite)`) has none.
// `reused: { verifiedAt, ms }` marks a skip whose stored result is valid (--results), with the time of the stored run.
import fs from "node:fs";
import path from "node:path";
import { recordsOf } from "./module-results.mjs";

const LINE = /^(PASS|FAIL|SKIP) (\S+)(?: — (.*?))?(?: \((\d+)ms\))?\s*$/;
const REUSED = /^reused: passed on the same content at (\S+) in (\d+) ms$/;
const GUARDS = /^\S+: \d+ tests, \d+ failed; tree-wide: (.+)$/;
// The time the guards pulled into a drive that selects none of their modules may take together
// (@boilerplate-loaders/selftest/module.md, `ownDriveOnly`). Over it the drive says so; never a failure, since a
// drive's per-test times vary with what runs beside them.
const GUARD_BUDGET_MS = 20000;

const args = process.argv.slice(2);
const summaryArg = args.find((a) => a.startsWith("--summary="));
const fileOf = (name) => args.find((a) => a.startsWith("--" + name + "="))?.slice(name.length + 3);
const [linesFile, stateFile, ...filters] = args.filter((a) => !/^--(summary|basis|records)=/.test(a));
if (!linesFile || !stateFile) {
    console.error("usage: node stage-selftest-report.mjs <lines-file> <failed-state-file> [--summary=<file>] <filter>...");
    process.exit(2);
}

const ROOT = path.join(import.meta.dirname, "../..");
const moduleOf = new Map();
for (const collection of fs.readdirSync(ROOT).filter((name) => name.endsWith("-modules") || name === "@boilerplate-loaders" || name === "@boilerplate-general"))
    for (const name of fs.readdirSync(path.join(ROOT, collection))) if (!moduleOf.has(name)) moduleOf.set(name, collection + "/" + name);

const out = [];
const guards = new Set(); // `<thread>\t<key>` of every tree-wide guard a thread held
for (const raw of fs.readFileSync(linesFile, "utf8").split("\n")) {
    const tab = raw.indexOf("\t");
    if (tab < 0) continue;
    const thread = raw.slice(0, tab);
    const held = raw.slice(tab + 1).match(GUARDS);
    if (held) for (const key of held[1].split(" ").filter(Boolean)) guards.add(thread + "\t" + key);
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
for (const e of out) if (guards.has((e.thread ?? "-") + "\t" + e.test)) e.treeWide = true;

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
if (fileOf("basis") && fs.existsSync(fileOf("basis"))) {
    const set = recordsOf({ ...JSON.parse(fs.readFileSync(fileOf("basis"), "utf8")), entries: out, verifiedAt: new Date().toISOString() });
    fs.writeFileSync(fileOf("records"), JSON.stringify(set) + "\n");
}

const failed = out.filter((e) => e.error).map((e) => (e.thread ?? "-") + "\t" + e.test);
fs.writeFileSync(stateFile, failed.length ? [...new Set(failed)].join("\n") + "\n" : "");
process.stdout.write(JSON.stringify(out) + "\n");
