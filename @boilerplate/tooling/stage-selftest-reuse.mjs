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

// `modules` are the drive's module filters, `failed` the keys of their failures that no pass has resolved (the state
// file of stage-selftest-report.mjs). Returns { reused: Set of the filters "<module>/" to leave out,
// lines: the result lines of the reused tests, notes: what to print, basis: { content, mode, required, guards, held, listed } or null }.
// `required` and `guards` are what recordsOf() takes: module -> test key -> the names of the threads that plan the test. `guards`
// holds the tree-wide guards of the modules: no stored result has them, but a module without their verdict proves nothing. `held` is
// the same for every test that a thread lists, those that a filter drive skips included: stage-selftest-report.mjs reads from it
// that a thread no longer has a test. `listed` names the threads that gave their list: a thread can start after that.
// Decision: a module with a tree-wide guard always runs. Each drive runs the guard, and its verdict is about the whole tree, which
// the content of the module does not cover. The caller also refuses a module that is reused and has a result of this drive.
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
    const guards = {};
    const held = {};
    const reused = new Set();
    const lines = [];
    const prefixOf = (module) => module.slice(module.indexOf("/") + 1) + "/";
    const usable = new Map(); // module -> its keys
    for (const module of modules.filter((m) => content.modules[m])) {
        const prefix = prefixOf(module);
        const threadsBy = (list) => {
            const keys = [...new Set(threads.flatMap((t) => t[list] ?? []))].filter((key) => key.startsWith(prefix)).sort();
            return Object.fromEntries(keys.map((key) => [key, threads.filter((t) => t[list]?.includes(key)).map((t) => t.name)]));
        };
        required[module] = threadsBy("planned");
        guards[module] = threadsBy("guards");
        held[module] = threadsBy("held");
        const keys = Object.keys(required[module]);
        if (!keys.length) continue;
        const reasons = invalid({ record: records[module], content, module, mode, required: required[module] });
        const red = failed.filter((key) => key.startsWith(prefix));
        const own = Object.keys(guards[module]);
        if (own.length) reasons.push("each drive runs its tree-wide guard: " + own.join(", "));
        if (red.length) reasons.push("no pass since a failure in an earlier drive: " + red.join(", "));
        if (reasons.length) {
            notes.push("runs " + module + ": " + reasons.join("; "));
            continue;
        }
        usable.set(module, keys);
    }
    // Pitfall: the CLI takes a filter as a substring, so `assistant/` also selects `mail-assistant/one`. Without its own filter such
    // a module would still run, and the report would state its tests as run and as reused. It runs whole instead. One pass is
    // enough: a filter that contains the prefix of such a module also contains the filter that selected it.
    const sent = modules.filter((m) => !usable.has(m)).map(prefixOf);
    for (const [module, keys] of usable) {
        const by = sent.find((filter) => keys.some((key) => key.includes(filter)));
        if (by) {
            notes.push("runs " + module + ": the filter " + by + " also selects its tests");
            continue;
        }
        const { tests, verifiedAt } = records[module];
        const ms = keys.reduce((sum, key) => sum + (tests[key].ms ?? 0), 0);
        notes.push("reuses " + module + ": " + keys.length + " tests (" + ms + " ms) passed on the same content at " + verifiedAt);
        reused.add(prefixOf(module));
        delete required[module];
        for (const key of keys) lines.push("SKIP " + key + " — reused: passed on the same content at " + verifiedAt + " in " + (tests[key].ms ?? 0) + " ms (0ms)");
    }
    // A reused module ran nothing, so `required` does not hold it: this drive proves nothing new about it.
    return { reused, lines, notes, basis: { content, mode, required, guards, held, listed: threads.map((t) => t.name) } };
}
