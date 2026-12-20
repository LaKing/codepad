// @DOC Pins what a stage drive (stage-module-selftest.sh) makes of its threads' replies offline, against fixture threads that run the real selftest runner: a lost reply is no evidence, and a verdict never depends on its text.
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

// The harness reaches no thread of this instance: its threads are processes of their own under the scratch directory.
export default async function stageSelftestRepliesOffline() {
    mkdirSync(ß.RUNTIME.temporary, { recursive: true });
    const scratch = mkdtempSync(path.join(ß.RUNTIME.temporary, "stage-selftest-replies-"));
    try {
        const { stdout } = await promisify(execFile)(process.execPath, ["@boilerplate/tooling/test-stage-selftest-replies.mjs", scratch], { cwd: ß.CWD, timeout: 170000 });
        if (!stdout.includes("stage-selftest-replies checks passed")) throw new Error("test-stage-selftest-replies.mjs did not pass:\n" + stdout);
    } catch (e) {
        if (e.stdout) throw new Error("test-stage-selftest-replies.mjs FAILED:\n" + e.stdout, { cause: e });
        throw e;
    } finally {
        rmSync(scratch, { recursive: true, force: true });
    }
}

export const heavy = "31 s measured offline on 2026-12-12";

export const isolated = "Fixture threads are child processes with private command and progress files in the test directory.";
