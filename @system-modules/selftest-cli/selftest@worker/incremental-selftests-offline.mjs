// @DOC Runs the offline fixture tests of the incremental selftest tools (@boilerplate/documentation/incremental-selftests.md): inventory, diff, impact, plan and dispatch, runtime observation, and an unreadable thread declaration or a failed resource read that must not end as a success.
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

export default async function incrementalSelftestsOffline() {
    mkdirSync(ß.RUNTIME.temporary, { recursive: true });
    const scratch = mkdtempSync(path.join(ß.RUNTIME.temporary, "incremental-selftests-"));
    try {
        for (const name of [
            "test-selftest-inventory-graph",
            "test-selftest-population",
            "test-selftest-loader-forms",
            "test-selftest-unknown-population",
            "test-selftest-resources-plan",
            "test-selftest-resource-evidence",
            "test-selftest-resource-readers",
            "test-selftest-observation",
            "test-selftest-observation-merge",
            "test-selftest-observation-runtime",
            "test-selftest-observation-alone",
            "test-selftest-observation-listeners",
            "test-selftest-observation-owners",
            "test-selftest-observation-nested",
            "test-selftest-observation-cleanup",
            "test-selftest-observation-cli",
            "test-selftest-observation-report",
        ]) {
            // Each test makes its fixtures under TMPDIR. The directory below removes them also after a timeout.
            // tests.sh, which one of them drives, starts `node` from PATH: it must be the Node this thread runs on.
            const PATH = path.dirname(process.execPath) + path.delimiter + process.env.PATH;
            const options = { cwd: ß.CWD, timeout: 80000, env: { ...process.env, PATH, TMPDIR: scratch } };
            const { stdout } = await promisify(execFile)(process.execPath, ["@boilerplate/tooling/" + name + ".mjs"], options);
            if (!stdout.includes(name + " OK")) throw new Error(name + " did not pass:\n" + stdout);
        }
    } finally {
        rmSync(scratch, { recursive: true, force: true });
    }
}

export const isolated = "Fixture applications, stub thread CLIs and their files live in a private scratch directory of child processes.";
