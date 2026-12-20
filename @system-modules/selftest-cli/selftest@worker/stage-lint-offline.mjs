// @DOC Pins the modules tier's lint step (stage-lint.sh) offline: the offline gates run after ESLint and on the "no files to lint" path, and an unlisted service-factory call fails the step by name.
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

// The harness runs the real gates twice over a linked copy of the tree; below the runner's 180 s deadline.
export default async function stageLintOffline() {
    mkdirSync(ß.RUNTIME.temporary, { recursive: true });
    const scratch = mkdtempSync(path.join(ß.RUNTIME.temporary, "stage-lint-"));
    try {
        const { stdout } = await promisify(execFile)("bash", ["@boilerplate/tooling/test-stage-lint.sh", scratch], { cwd: ß.CWD, timeout: 170000, maxBuffer: 16 * 1024 * 1024 });
        if (!stdout.includes("stage-lint checks passed")) throw new Error("test-stage-lint.sh did not pass:\n" + stdout);
    } catch (e) {
        if (e.stdout) throw new Error("test-stage-lint.sh FAILED:\n" + e.stdout, { cause: e });
        throw e;
    } finally {
        rmSync(scratch, { recursive: true, force: true });
    }
}

export const isolated = "The child reads the project and edits only its own candidate copy and stub ESLint log.";
