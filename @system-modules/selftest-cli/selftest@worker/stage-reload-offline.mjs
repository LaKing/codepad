// @DOC Pins the modules tier's load diff and restart branches (stage-load.sh, stage-reload.sh), how a command enters the unit of an instance (stage-enter.sh) and the ordered waves of reload.sh offline, against stub instance scripts.
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const CHECKS = {
    "test-stage-enter.sh": "stage-enter checks passed",
    "test-stage-reload.sh": "stage-reload checks passed",
    "test-reload-waves.sh": "reload waves checks passed",
};

// The harness restarts nothing: the fake instance's restart.sh, ready.sh, thread CLIs and (stage-reload) reload.sh are stubs.
export default async function stageReloadOffline() {
    mkdirSync(ß.RUNTIME.temporary, { recursive: true });
    const scratch = mkdtempSync(path.join(ß.RUNTIME.temporary, "stage-reload-"));
    try {
        for (const [script, passed] of Object.entries(CHECKS)) {
            try {
                const { stdout } = await promisify(execFile)("bash", ["@boilerplate/tooling/" + script, path.join(scratch, script)], { cwd: ß.CWD, timeout: 120000 });
                if (!stdout.includes(passed)) throw new Error(script + " did not pass:\n" + stdout);
            } catch (e) {
                if (e.stdout) throw new Error(script + " FAILED:\n" + e.stdout, { cause: e });
                throw e;
            }
        }
    } finally {
        rmSync(scratch, { recursive: true, force: true });
    }
}

export const isolated = "The scripts use private instance trees with stub service and thread commands.";
