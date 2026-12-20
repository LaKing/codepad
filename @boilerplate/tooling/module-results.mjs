// @DOC The rule of testresults.json: when the stored test results of a module are valid, which modules a change puts under check, and which records a finished drive gives.
//
// `content` is what module-content.mjs returns for a tree. A module is "<collection>/<module>"; a test key is "<module>/<name>".
// stage-selftest-run.mjs asks invalid(), stage-selftest-report.mjs asks recordsOf(); a caller that plans a drive asks scopeOf().
// Nothing here reads or writes a module's file: the caller of a drive owns it (@boilerplate/documentation/incremental-selftests.md).
import { createHash } from "node:crypto";

export const RESULTS_SCHEMA = "module-testresults/v1";
export const RECORDS_SCHEMA = "module-testresults-set/v1";

const moduleOfKey = (key) => key.slice(0, key.indexOf("/"));
const codeOf = (content, names) => Object.fromEntries(names.map((m) => [m, content.modules[m].code]));

// The inputs of a module's tests in this tree: what a record stores beside the results, and what it is compared with.
export function inputsOf(content, module, mode) {
    const { code, tests, dependencies, testDependencies } = content.modules[module];
    return {
        codeChecksum: code,
        testsChecksum: tests,
        coreChecksum: content.core,
        dependencies: codeOf(content, dependencies),
        testDependencies: codeOf(content, testDependencies),
        mode,
    };
}

// One text for the inputs of a module's tests without the run mode: what a record carries as `content`, and what module-scope.mjs
// prints for a tree. A caller compares the two to tell which content a record describes. Only invalid() decides its validity.
export function contentIdentity(content, module) {
    const { codeChecksum, testsChecksum, coreChecksum, dependencies, testDependencies } = inputsOf(content, module);
    const sorted = (codes) => Object.entries(codes).sort(([a], [b]) => (a < b ? -1 : 1));
    return (
        "sha256:" +
        createHash("sha256")
            .update(JSON.stringify([codeChecksum, testsChecksum, coreChecksum, sorted(dependencies), sorted(testDependencies)]))
            .digest("hex")
    );
}

const differing = (stored, current) => [...new Set([...Object.keys(stored ?? {}), ...Object.keys(current)])].filter((m) => stored?.[m] !== current[m]).sort();

// Why the record cannot replace a run of the module, one text for each reason; empty when it can. `required` are the keys
// that this drive would run. A record from an application that registers fewer tests of the module lacks a key here.
export function invalid({ record, content, module, mode, required }) {
    if (!content.modules[module]) return ["the module is not in the tree"];
    if (!record) return ["no stored result"];
    if (record.schema !== RESULTS_SCHEMA || record.module !== module || typeof record.tests !== "object" || record.tests === null) return ["the stored result is unreadable"];
    if (!mode) return ["the run mode of the threads is unknown"];
    const now = inputsOf(content, module, mode);
    const reasons = [];
    if (record.codeChecksum !== now.codeChecksum) reasons.push("its code changed");
    if (record.testsChecksum !== now.testsChecksum) reasons.push("its tests changed");
    if (record.coreChecksum !== now.coreChecksum) reasons.push("the core changed");
    for (const m of differing(record.dependencies, now.dependencies)) reasons.push("its dependency " + m + " changed");
    for (const m of differing(record.testDependencies, now.testDependencies)) reasons.push("the test dependency " + m + " changed");
    if (record.mode !== mode) reasons.push("the stored result is from " + record.mode + " mode");
    const missing = required.filter((key) => record.tests[key]?.result !== "pass");
    if (missing.length) reasons.push("no stored pass for " + missing.join(", "));
    return reasons;
}

// The modules that a change from `before` to `after` puts under check, each with why. A changed test concerns only its own
// module. A changed core puts no module under check: it makes every record invalid, and a person decides on a full run.
export function scopeOf(before, after) {
    const why = new Map();
    const add = (module, text) => why.set(module, [...(why.get(module) ?? []), text]);
    const changed = new Set();
    for (const [module, now] of Object.entries(after.modules)) {
        const was = before.modules[module];
        if (!was) add(module, "new module");
        else if (was.code !== now.code) add(module, "its code changed");
        if (was && was.tests !== now.tests) add(module, "its tests changed");
        if (was?.code !== now.code) changed.add(module);
    }
    for (const module of Object.keys(before.modules)) if (!after.modules[module]) changed.add(module);
    for (const [module, now] of Object.entries(after.modules)) {
        // A deleted dependency leaves the graph with the module, so the edges of both trees count.
        const was = before.modules[module];
        for (const m of new Set([...now.dependencies, ...(was?.dependencies ?? [])])) if (changed.has(m)) add(module, "its dependency " + m + " changed");
        for (const m of new Set([...now.testDependencies, ...(was?.testDependencies ?? [])])) if (changed.has(m)) add(module, "the test dependency " + m + " changed");
    }
    return Object.fromEntries([...why].sort(([a], [b]) => (a < b ? -1 : 1)));
}

// What a finished drive proves. `entries` are the rows of its selftest report, `required` the keys it had to run for each
// module. A module gives a record when each required test passed on each thread that ran it; otherwise it is named in
// `failed` with the reason, and its caller removes an older record of the same content.
export function recordsOf({ content, mode, entries, required, verifiedAt }) {
    const records = {};
    const failed = {};
    for (const [module, keys] of Object.entries(required)) {
        const name = module.slice(module.indexOf("/") + 1);
        const rows = entries.filter((e) => moduleOfKey(e.test) === name && !e.skipped && e.thread);
        const tests = {};
        for (const key of keys) {
            const runs = rows.filter((e) => e.test === key);
            if (runs.length)
                tests[key] = { result: runs.some((e) => e.error) ? "fail" : "pass", threads: runs.map((e) => e.thread).sort(), ms: runs.reduce((sum, e) => sum + (e.ms ?? 0), 0) };
        }
        const red = [...new Set(rows.filter((e) => e.error).map((e) => e.test))];
        const absent = keys.filter((key) => !tests[key]);
        if (red.length) failed[module] = "failed: " + red.join(", ");
        else if (absent.length) failed[module] = "did not run: " + absent.join(", ");
        else if (!mode) failed[module] = "the run mode of the threads is unknown";
        else if (keys.length)
            records[module] = { schema: RESULTS_SCHEMA, module, content: contentIdentity(content, module), ...inputsOf(content, module, mode), tests, verifiedAt };
    }
    return { schema: RECORDS_SCHEMA, records, failed };
}

// The records a caller hands to a drive, or a reason why none of them is used.
export function readRecords(text) {
    try {
        const set = JSON.parse(text);
        if (set?.schema === RECORDS_SCHEMA && set.records && typeof set.records === "object" && !Array.isArray(set.records)) return { records: set.records };
        return { records: {}, error: "unknown format" };
    } catch (e) {
        return { records: {}, error: e.message };
    }
}
