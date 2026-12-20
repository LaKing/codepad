// @DOC Runs the offline regression of what tests.sh --affected leaves behind (@boilerplate/documentation/incremental-selftests.md): a failed module stays unresolved, overlapping runs keep the failures of each other, and no partial run leaves a false release proof.
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

export default async function affectedStateOffline() {
    mkdirSync(ß.RUNTIME.temporary, { recursive: true });
    const scratch = mkdtempSync(path.join(ß.RUNTIME.temporary, "affected-state-"));
    try {
        // tests.sh starts `node` from PATH: it must be the Node this thread runs on. The directory above also removes what the
        // child leaves after a timeout.
        const PATH = path.dirname(process.execPath) + path.delimiter + process.env.PATH;
        const options = { cwd: ß.CWD, timeout: 160000, env: { ...process.env, PATH, TMPDIR: scratch } };
        const { stdout } = await promisify(execFile)(process.execPath, ["@boilerplate/tooling/test-selftest-affected-state.mjs"], options);
        if (!stdout.includes("test-selftest-affected-state OK")) throw new Error("test-selftest-affected-state did not pass:\n" + stdout);
    } finally {
        rmSync(scratch, { recursive: true, force: true });
    }
}

export const isolated = "Fixture applications, fake thread CLIs and their files live in a private scratch directory of child processes.";
