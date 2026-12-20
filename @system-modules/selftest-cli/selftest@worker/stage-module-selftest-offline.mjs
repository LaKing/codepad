// @DOC Pins the modules tier's test step (stage-module-selftest.sh, stage-selftest-report.mjs) offline, against stub CLI sockets of current and older threads.
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

// The harness reaches no thread: the fake instance's runtime/processes/cli/T.<thread> are logging stubs.
export default async function stageModuleSelftestOffline() {
    mkdirSync(ß.RUNTIME.temporary, { recursive: true });
    const scratch = mkdtempSync(path.join(ß.RUNTIME.temporary, "stage-module-selftest-"));
    try {
        const { stdout } = await promisify(execFile)("bash", ["@boilerplate/tooling/test-stage-module-selftest.sh", scratch], { cwd: ß.CWD, timeout: 120000 });
        if (!stdout.includes("stage-module-selftest checks passed")) throw new Error("test-stage-module-selftest.sh did not pass:\n" + stdout);
    } catch (e) {
        if (e.stdout) throw new Error("test-stage-module-selftest.sh FAILED:\n" + e.stdout, { cause: e });
        throw e;
    } finally {
        rmSync(scratch, { recursive: true, force: true });
    }
}

export const isolated = "All test requests go to stub CLIs in a private scratch tree.";
