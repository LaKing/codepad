// @DOC Pins stage-base-state.sh (the base instance's own secrets, config and .env: save, check, restore, adopt, and the node-identity guard that keeps a foreign copy out of the reference) offline, against a fake base and store.
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

// The harness starts nothing and needs no root: the script runs unprivileged over a scratch tree.
export default async function stageBaseStateOffline() {
    mkdirSync(ß.RUNTIME.temporary, { recursive: true });
    const scratch = mkdtempSync(path.join(ß.RUNTIME.temporary, "stage-base-state-"));
    try {
        const { stdout } = await promisify(execFile)("bash", ["@boilerplate/tooling/test-stage-base-state.sh", scratch], { cwd: ß.CWD, timeout: 120000 });
        if (!stdout.includes("stage-base-state checks passed")) throw new Error("test-stage-base-state.sh did not pass:\n" + stdout);
    } catch (e) {
        if (e.stdout) throw new Error("test-stage-base-state.sh FAILED:\n" + e.stdout, { cause: e });
        throw e;
    } finally {
        rmSync(scratch, { recursive: true, force: true });
    }
}

export const isolated = "Only the instance files and saved versions in a private scratch tree are used.";
