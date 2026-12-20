// @DOC Pins the boot-free selftest inventory (@boilerplate/tooling/selftest-inventory.mjs) to the running thread's registrations: same application, lifecycle, roles, keys, sources, once and skip rules; a remaining difference has a named rule.
/* global ß */
import { execFile } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const treeWide =
    "reads every threads.mjs and every selftest declaration of the tree; a declaration the boot-free reader cannot follow, or reads otherwise than the loader, fails it";
export const ownDriveOnly = "one 2-3 s child process on every thread; tests.sh --affected reports an unreadable declaration itself";

// The child reads the tree as tests.sh --inspect inventory does, with this thread's Node and off its event loop.
// It exits 1 for an incomplete inventory and still prints it, so the JSON decides, not the exit code.
function readStatic() {
    const args = ["@boilerplate/tooling/selftest-exec.mjs", "--inspect", "inventory", "--candidate", ß.CWD, "--starter", ß.STARTER];
    return new Promise((resolve, reject) =>
        execFile(process.execPath, args, { cwd: ß.CWD, timeout: 120000, maxBuffer: 256 * 1024 * 1024 }, (error, stdout, stderr) => {
            try {
                resolve(JSON.parse(stdout));
            } catch (e) {
                reject(new Error("selftest-exec.mjs --inspect inventory printed no inventory: " + (stderr || error?.message || e.message), { cause: error ?? e }));
            }
        }),
    );
}

export default async function staticInventoryAgreement() {
    if (ß.thread.persona() !== ß.THREAD) return ß.selftest.skip("a persona thread takes its roles at launch; no source declares them");
    if ((ß.REPOSITORIES ?? [ß.CWD]).some((repository) => path.resolve(repository) !== path.resolve(ß.CWD))) return ß.selftest.skip("the static inventory reads one repository");
    const tooling = path.join(ß.CWD, "@boilerplate/tooling");
    const { normalizeRunnerInventory } = await import(pathToFileURL(path.join(tooling, "selftest-inventory.mjs")).href);
    const { reconcileInventories } = await import(pathToFileURL(path.join(tooling, "selftest-reconcile.mjs")).href);

    const staticInventory = await readStatic();
    if (staticInventory.incomplete.length > 0) throw new Error("the static inventory is incomplete:\n  " + staticInventory.incomplete.join("\n  "));

    // The options of the static inventory: benchmarks held, and no instance kind, which a source tree does not have.
    const live = ß.selftest.inventory({ benchmarks: true, ephemeral: false });
    const runnerInventory = normalizeRunnerInventory({ application: live.application, liveThreads: { [ß.THREAD]: live }, dev: ß.DEV === true });
    const { counts, explained, differences } = reconcileInventories({ staticInventory, runnerInventory });
    if (differences.length > 0) throw new Error("the static inventory disagrees with the runner:\n  " + differences.join("\n  "));

    const { static: planned, runner } = counts[ß.THREAD];
    const pending = explained.filter((e) => e.rule === "pending-migration").length;
    if (planned - runner !== pending) throw new Error("static " + planned + " and runner " + runner + " differ by more than the " + pending + " explained by pending-migration");
    return ß.selftest.note("static " + planned + ", runner " + runner + ", pending-migration " + pending);
}
