// @DOC The rule of testresults.json: when the stored test results of a module are valid, which modules a change puts under check, and which records a finished drive gives.
//
// `content` is what module-content.mjs returns for a tree. A module is "<collection>/<module>"; a test key is "<module>/<name>".
// stage-selftest-run.mjs asks invalid(), stage-selftest-report.mjs asks recordsOf(); a caller that plans a drive asks scopeOf().
// Nothing here reads or writes a module's file: the caller of a drive owns it (@boilerplate/documentation/incremental-selftests.md).
import { createHash } from "node:crypto";

export const RESULTS_SCHEMA = "module-testresults/v1";
export const RECORDS_SCHEMA = "module-testresults-set/v1";

const moduleOfKey = (key) => key.slice(0, key.indexOf("/"));
const nameOf = (module) => module.slice(module.indexOf("/") + 1);
// A test key has the name of its module without the collection. With two modules of one name, nothing tells whose test ran.
const isAmbiguous = (content, module) => Boolean(content.ambiguous?.includes(nameOf(module)));
const AMBIGUOUS = "another module of the tree has the same name";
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

// Why the record cannot replace a run of the module, one text for each reason; empty when it can. `required` is what this drive
// would run, as in recordsOf(): test key -> the names of its threads. A record from an application that registers fewer tests of
// the module, or has a test on fewer threads, lacks a pair here.
export function invalid({ record, content, module, mode, required }) {
    if (!content.modules[module]) return ["the module is not in the tree"];
    if (isAmbiguous(content, module)) return [AMBIGUOUS];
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
    const passed = (key, thread) => record.tests[key]?.result === "pass" && record.tests[key].threads?.includes(thread) === true;
    const missing = Object.entries(required).flatMap(([key, threads]) => threads.filter((thread) => !passed(key, thread)).map((thread) => key + " on " + thread));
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
// module, each with the names of its threads, `guards` the same for its tree-wide guards, which a record does not hold. A module gives a record when each required test passed on each of its threads.
// Otherwise it is in one of two maps with the reason:
//   failed   a test failed on a thread, or has no result on one of its threads. This is a failure of the drive.
//            Both are named: devpanel can prove a failed test inherited from the base, but never a test that did not run.
//   skipped  nothing of that, but a test skipped itself (`selfSkipped`: ß.selftest.skip), or another module has the same name.
//            No failure, and no pass. The same when a thread outside `listed` reports a test of the module: what else it has to
//            run there is not known.
// Pitfall: the caller keeps the older record of a skipped module, and that record can be valid for this content when a failure
// was the reason for the run. So stage-selftest-report.mjs keeps that failure in the state file that the next drive reads.
// Pitfall: a reason does not make a skip deliberate. The runner also gives one to a test that it did not start.
export function recordsOf({ content, mode, entries, required, guards = {}, listed = null, verifiedAt }) {
    const records = {};
    const failed = {};
    const skipped = {};
    for (const [module, threadsOf] of Object.entries(required)) {
        const name = nameOf(module);
        const keys = Object.keys(threadsOf);
        const all = entries.filter((e) => moduleOfKey(e.test) === name && e.thread);
        const rows = all.filter((e) => !e.skipped);
        const tests = {};
        const absent = [];
        const selfSkipped = [];
        // One key can be a guard on one thread and a plain test on another.
        const own = guards[module] ?? {};
        for (const key of new Set([...keys, ...Object.keys(own)])) {
            const runs = rows.filter((e) => e.test === key);
            if (runs.length && keys.includes(key))
                tests[key] = { result: runs.some((e) => e.error) ? "fail" : "pass", threads: runs.map((e) => e.thread).sort(), ms: runs.reduce((sum, e) => sum + (e.ms ?? 0), 0) };
            for (const thread of new Set([...(threadsOf[key] ?? []), ...(own[key] ?? [])].filter((t) => !runs.some((e) => e.thread === t)))) {
                const skip = all.find((e) => e.test === key && e.thread === thread);
                const text = key + " on " + thread + (skip?.reason ? " (" + skip.reason + ")" : "");
                (skip?.selfSkipped === true && skip.reason?.trim() ? selfSkipped : absent).push(text);
            }
        }
        const late = listed ? [...new Set(all.map((e) => e.thread))].filter((t) => !listed.includes(t)) : [];
        const red = [...new Set(rows.filter((e) => e.error).map((e) => e.test))];
        const reasons = [];
        if (red.length) reasons.push("failed: " + red.join(", "));
        if (absent.length) reasons.push("did not run: " + absent.join(", "));
        if (reasons.length) failed[module] = reasons.join("; ");
        else if (!mode) failed[module] = "the run mode of the threads is unknown";
        else if (isAmbiguous(content, module)) skipped[module] = AMBIGUOUS;
        else if (late.length) skipped[module] = "started after the test lists were read: " + late.join(", ");
        else if (selfSkipped.length) skipped[module] = "skipped itself: " + selfSkipped.join(", ");
        else if (keys.length)
            records[module] = { schema: RESULTS_SCHEMA, module, content: contentIdentity(content, module), ...inputsOf(content, module, mode), tests, verifiedAt };
    }
    return { schema: RECORDS_SCHEMA, records, failed, skipped };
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
