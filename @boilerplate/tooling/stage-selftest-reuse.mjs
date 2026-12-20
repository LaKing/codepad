// @DOC Leaves out of a filter drive of stage-module-selftest.sh the modules whose stored results are valid (--results=<file>), and keeps what stage-selftest-report.mjs needs to make new records.
//
// The file is the caller's `module-testresults-set/v1` (module-results.mjs). It is compared with the tree of the instance,
// so with the code that the threads run. Doubt never leaves a module out: a damaged file, a thread that gives no list or
// whose mode is unknown, and a tree that cannot be read each run every module, and the output says why.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { invalid, readRecords } from "./module-results.mjs";
import { together } from "./stage-selftest-pool.mjs";

// Asks the threads for the tests this drive would run. Returns those that run, each with `planned`: its keys, or null.
export async function planned(threads, jobs) {
    const states = await together(threads, jobs, (thread) => thread.describe());
    const present = threads.filter((thread, i) => states[i] !== "absent" && !thread.task);
    await together(present, jobs, async (thread) => {
        thread.planned = states[threads.indexOf(thread)] === "running" ? await thread.plan() : null;
    });
    return present;
}

// `modules` are the drive's module filters, `failed` the keys of the previous drive's failures. Returns { reused: Set of
// the filters "<module>/" to leave out, lines: the result lines of the reused tests, notes: what to print, basis: { content, mode, required } or null }.
export function planReuse({ file, root, modules, threads, failed }) {
    const none = (why) => ({ reused: new Set(), lines: [], notes: ["stored results not used: " + why], basis: null });
    const unlisted = threads.filter((t) => !t.planned);
    if (unlisted.length) return none("no test list from " + unlisted.map((t) => t.name).join(", "));
    const modes = new Set(threads.map((t) => t.mode ?? null));
    const mode = modes.size === 1 ? [...modes][0] : null;
    if (!mode) return none("the threads name no common run mode");
    let content;
    try {
        // As a command, not as an import: a candidate tree has no node_modules, so the command restarts itself with Node's own
        // parser, and this process runs without the flag that needs.
        const answer = execFileSync(process.execPath, [path.join(import.meta.dirname, "module-content.mjs"), root], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
        content = JSON.parse(answer);
    } catch (e) {
        return none("the tree cannot be read: " + String(e.stderr || e.message).trim());
    }
    const { records, error } = readRecords(fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "");
    const notes = error ? ["stored results not used: " + error] : [];
    const required = {};
    const reused = new Set();
    const lines = [];
    for (const module of modules.filter((m) => content.modules[m])) {
        const prefix = module.slice(module.indexOf("/") + 1) + "/";
        required[module] = [...new Set(threads.flatMap((t) => t.planned))].filter((key) => key.startsWith(prefix)).sort();
        if (!required[module].length) continue;
        const reasons = invalid({ record: records[module], content, module, mode, required: required[module] });
        const red = failed.filter((key) => key.startsWith(prefix));
        if (red.length) reasons.push("failed in the previous drive: " + red.join(", "));
        if (reasons.length) {
            notes.push("runs " + module + ": " + reasons.join("; "));
            continue;
        }
        const { tests, verifiedAt } = records[module];
        const keys = required[module];
        const ms = keys.reduce((sum, key) => sum + (tests[key].ms ?? 0), 0);
        notes.push("reuses " + module + ": " + keys.length + " tests (" + ms + " ms) passed on the same content at " + verifiedAt);
        reused.add(prefix);
        delete required[module];
        for (const key of keys) lines.push("SKIP " + key + " — reused: passed on the same content at " + verifiedAt + " in " + (tests[key].ms ?? 0) + " ms (0ms)");
    }
    // A reused module ran nothing, so `required` does not hold it: this drive proves nothing new about it.
    return { reused, lines, notes, basis: { content, mode, required } };
}
