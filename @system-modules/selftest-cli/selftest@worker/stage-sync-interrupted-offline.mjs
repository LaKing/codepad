// @DOC Pins stage-instance.sh sync-deps --revert after a sync that did not complete (killed at the base's stop, install or start), after a completed one with and without added system packages, and what a revert cannot undo (system packages, a node_modules no root owns), offline, against a fake base.
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

// The harness starts nothing and needs no root: the service, the install and dnf are stubs, root discovery is the
// real dependencies.mjs run with this thread's own Node (STAGE_NODE).
export default async function stageSyncInterruptedOffline() {
    mkdirSync(ß.RUNTIME.temporary, { recursive: true });
    const scratch = mkdtempSync(path.join(ß.RUNTIME.temporary, "stage-sync-interrupted-"));
    try {
        const env = { ...process.env, STAGE_NODE: process.execPath };
        const { stdout } = await promisify(execFile)("bash", ["@boilerplate/tooling/test-stage-sync-interrupted.sh", scratch], { cwd: ß.CWD, env, timeout: 180000 });
        if (!stdout.includes("stage-sync-interrupted checks passed")) throw new Error("test-stage-sync-interrupted.sh did not pass:\n" + stdout);
    } catch (e) {
        if (e.stdout) throw new Error("test-stage-sync-interrupted.sh FAILED:\n" + e.stdout, { cause: e });
        throw e;
    } finally {
        rmSync(scratch, { recursive: true, force: true });
    }
}

export const heavy = "46 s measured in the full suite of 2026-12-04";

export const isolated = "The child interrupts only its own stub sync processes in a private scratch tree.";
