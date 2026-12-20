// @DOC Compares the static selftest inventory of an application with the inventory of its running threads and names the rule behind every remaining difference.
import { codePointCompare, same } from "./release-receipt.mjs";
import { PENDING_MIGRATION } from "./selftest-inventory.mjs";

// Compares a static and a runner inventory of one application, made with the same selection options. The two count
// different populations, so each static-only part is `explained` by a named rule or is a difference:
//   thread-not-asked    the runner inventory holds no answer of that thread (a task that ended, a manual thread)
//   pending-migration   a migration module's test: the worker registers it only while the migration is pending
// A difference names the thread, the key, the field and both values. What either side could not read is one too.
export function reconcileInventories({ staticInventory, runnerInventory }) {
    const differences = [...staticInventory.incomplete, ...runnerInventory.incomplete];
    const values = (a, b) => ": static " + JSON.stringify(a) + ", runner " + JSON.stringify(b);
    const explained = [];
    const counts = {};
    for (const [thread, live] of Object.entries(runnerInventory.threads)) {
        const planned = staticInventory.threads[thread];
        if (!planned) {
            differences.push(thread + ": the static registry does not hold this thread");
            continue;
        }
        counts[thread] = { static: planned.testCount, runner: live.testCount };
        for (const field of ["lifecycle", "roles"])
            if (!same(planned[field], live[field])) differences.push(thread + ": " + field + " differ" + values(planned[field], live[field]));
        const duplicates = (inventory) => inventory.duplicateKeys.filter((d) => d.thread === thread);
        const [planDuplicates, liveDuplicates] = [duplicates(staticInventory), duplicates(runnerInventory)];
        if (!same(planDuplicates, liveDuplicates)) differences.push(thread + ": duplicate keys differ" + values(planDuplicates, liveDuplicates));
        for (const key of [...new Set([...Object.keys(planned.tests), ...Object.keys(live.tests)])].sort(codePointCompare)) {
            const { parseError: _parseError, ...expected } = planned.tests[key] ?? {};
            const actual = live.tests[key];
            const pending = expected.variants?.includes(PENDING_MIGRATION);
            if (!actual && pending) explained.push({ rule: "pending-migration", thread, key });
            else if (!actual) differences.push(thread + ": " + key + " is not registered by the runner");
            else if (!expected.key) differences.push(thread + ": " + key + " is not in the static inventory");
            else {
                if (pending) expected.variants = expected.variants.filter((v) => v !== PENDING_MIGRATION);
                const fields = Object.keys(expected).filter((field) => !same(expected[field], actual[field]));
                for (const field of fields) differences.push(thread + ": " + key + " differs in " + field + values(expected[field], actual[field]));
            }
        }
    }
    for (const thread of Object.keys(staticInventory.threads)) if (!runnerInventory.threads[thread]) explained.push({ rule: "thread-not-asked", thread, key: null });
    return { agree: differences.length === 0, counts, explained, differences };
}
