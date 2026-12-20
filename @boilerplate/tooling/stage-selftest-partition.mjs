// @DOC Selects whole service threads for one of two isolated stage instances and records the complete inventory on both.
import fs from "node:fs";

// Each instance has its own database, process tree and files. Never divide the tests of one thread.
// The caller needs the same plan from both instances, including the threads this one will not run.
export function partition(threads, part, inventory) {
    if (!part) return threads;
    if (part !== "worker" && part !== "others") throw new Error("invalid selftest partition");
    const seen = new Set();
    const plan = threads.map(({ name, expected, skipped, listed }) => {
        if (seen.has(name) || !listed || new Set(expected).size !== expected.length) throw new Error("no complete, unique test list for " + name);
        seen.add(name);
        return { thread: name, tests: expected, skipped };
    });
    if (!seen.has("worker") || seen.size < 2) throw new Error("partitioning needs the worker and another service thread");
    fs.writeFileSync(inventory, JSON.stringify({ version: 1, part, plan }) + "\n");
    return threads.filter(({ name }) => (name === "worker") === (part === "worker"));
}
