// @DOC Pins stored module test results offline: what makes a testresults.json invalid (module-results.mjs, module-content.mjs) and what stage-module-selftest.sh --results leaves out.
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

// The harness reaches no thread: its instance and its threads are stubs under the scratch directory.
export default async function moduleResultsOffline() {
    mkdirSync(ß.RUNTIME.temporary, { recursive: true });
    for (const name of ["module-results", "stage-selftest-reuse"]) {
        const scratch = mkdtempSync(path.join(ß.RUNTIME.temporary, name + "-"));
        try {
            const { stdout } = await promisify(execFile)(process.execPath, ["@boilerplate/tooling/test-" + name + ".mjs", scratch], { cwd: ß.CWD, timeout: 120000 });
            if (!stdout.includes(name + " checks passed")) throw new Error("test-" + name + ".mjs did not pass:\n" + stdout);
        } finally {
            rmSync(scratch, { recursive: true, force: true });
        }
    }
}

export const isolated = "Source trees, stored results and stub CLIs are in a private scratch directory.";
