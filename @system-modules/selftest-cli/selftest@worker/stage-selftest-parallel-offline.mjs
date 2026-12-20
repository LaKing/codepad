// @DOC Pins the whole-suite stage drive (stage-module-selftest.sh --all) offline, against fixture threads that run the real selftest runner: overlap, stop rule, lost threads, inventory and comparison of two runs.
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

// The harness reaches no thread of this instance: its threads are processes of their own under the scratch directory.
export default async function stageSelftestParallelOffline() {
    mkdirSync(ß.RUNTIME.temporary, { recursive: true });
    const scratch = mkdtempSync(path.join(ß.RUNTIME.temporary, "stage-selftest-parallel-"));
    try {
        const { stdout } = await promisify(execFile)(process.execPath, ["@boilerplate/tooling/test-stage-selftest-parallel.mjs", scratch], { cwd: ß.CWD, timeout: 170000 });
        if (!stdout.includes("stage-selftest-parallel checks passed")) throw new Error("test-stage-selftest-parallel.mjs did not pass:\n" + stdout);
        return ß.selftest.note(stdout.match(/FIXTURE wall time: .*/)?.[0] ?? "no fixture time printed");
    } catch (e) {
        if (e.stdout) throw new Error("test-stage-selftest-parallel.mjs FAILED:\n" + e.stdout, { cause: e });
        throw e;
    } finally {
        rmSync(scratch, { recursive: true, force: true });
    }
}

export const heavy = "56 s measured offline on 2026-12-12";

export const isolated = "Fixture threads are child processes with private command and progress files in the test directory.";
