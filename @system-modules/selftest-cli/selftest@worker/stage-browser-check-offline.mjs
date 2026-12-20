// @DOC Pins the stage browser step (stage-browser-check.sh) offline, against a stub browser-check.sh in a fake instance: start directory, pinned Node, arguments and exit codes passed through, exit 2 for an instance without the playwright module.
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

// The harness reaches no browser and no thread: the fake instance's browser-check.sh is a logging stub.
export default async function stageBrowserCheckOffline() {
    mkdirSync(ß.RUNTIME.temporary, { recursive: true });
    const scratch = mkdtempSync(path.join(ß.RUNTIME.temporary, "stage-browser-check-"));
    try {
        const { stdout } = await promisify(execFile)("bash", ["@boilerplate/tooling/test-stage-browser-check.sh", scratch], { cwd: ß.CWD, timeout: 60000 });
        if (!stdout.includes("stage-browser-check checks passed")) throw new Error("test-stage-browser-check.sh did not pass:\n" + stdout);
    } catch (e) {
        if (e.stdout) throw new Error("test-stage-browser-check.sh FAILED:\n" + e.stdout, { cause: e });
        throw e;
    } finally {
        rmSync(scratch, { recursive: true, force: true });
    }
}

export const isolated = "The child script uses a private instance tree with a stub browser and CLI.";
