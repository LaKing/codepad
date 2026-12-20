// @DOC Pins stage-instance.sh deps-check (does the stage base run the dependency manifests its release receipt records, and whose sync stands if not: match only with full proof, every gap a named deviation) offline, against a fake base.
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

// The harness starts nothing and needs no root: the script runs unprivileged over a scratch tree, with this
// thread's own Node standing in for the base's (STAGE_NODE) and a stub for `dependencies.sh verify`.
export default async function stageDepsReceiptOffline() {
    mkdirSync(ß.RUNTIME.temporary, { recursive: true });
    const scratch = mkdtempSync(path.join(ß.RUNTIME.temporary, "stage-deps-receipt-"));
    try {
        const env = { ...process.env, STAGE_NODE: process.execPath };
        const { stdout } = await promisify(execFile)("bash", ["@boilerplate/tooling/test-stage-deps-receipt.sh", scratch], { cwd: ß.CWD, env, timeout: 120000 });
        if (!stdout.includes("stage-deps-receipt checks passed")) throw new Error("test-stage-deps-receipt.sh did not pass:\n" + stdout);
    } catch (e) {
        if (e.stdout) throw new Error("test-stage-deps-receipt.sh FAILED:\n" + e.stdout, { cause: e });
        throw e;
    } finally {
        rmSync(scratch, { recursive: true, force: true });
    }
}

export const isolated = "The child checks manifest copies and a stub dependency verifier under its own root.";
