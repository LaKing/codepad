// @DOC Runs the offline regressions of tests.sh --affected (@boilerplate/documentation/incremental-selftests.md): the module rule and the exit codes of a plan, and the dispatch over fake threads, where no invalid reply is a success.
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

export default async function affectedSelftestsOffline() {
    mkdirSync(ß.RUNTIME.temporary, { recursive: true });
    const scratch = mkdtempSync(path.join(ß.RUNTIME.temporary, "affected-selftests-"));
    try {
        // tests.sh starts `node` from PATH: it must be the Node this thread runs on. The directory above also removes what a
        // child leaves after a timeout, and all children end before it goes.
        const PATH = path.dirname(process.execPath) + path.delimiter + process.env.PATH;
        const options = { cwd: ß.CWD, timeout: 160000, env: { ...process.env, PATH, TMPDIR: scratch } };
        const names = ["test-selftest-affected-plan", "test-selftest-affected-request", "test-selftest-affected-run"];
        const runs = await Promise.allSettled(names.map((name) => promisify(execFile)(process.execPath, ["@boilerplate/tooling/" + name + ".mjs"], options)));
        for (const [i, run] of runs.entries()) {
            if (run.status === "rejected") throw run.reason;
            if (!run.value.stdout.includes(names[i] + " OK")) throw new Error(names[i] + " did not pass:\n" + run.value.stdout);
        }
    } finally {
        rmSync(scratch, { recursive: true, force: true });
    }
}

export const isolated = "Fixture applications, fake thread CLIs and their files live in a private scratch directory of child processes.";
