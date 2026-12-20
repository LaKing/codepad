// @DOC Pins hmr.sh start and apply offline, against stub ssh and rsync: upload before start, the answers of an older framework, the session named in every command, and one refusal message per phase.
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

// The harness reaches no host and no thread: ssh and rsync are logging stubs.
export default async function hmrStartOffline() {
    mkdirSync(ß.RUNTIME.temporary, { recursive: true });
    const scratch = mkdtempSync(path.join(ß.RUNTIME.temporary, "hmr-start-"));
    try {
        const { stdout } = await promisify(execFile)("bash", ["@boilerplate/tooling/test-hmr-start.sh", scratch], { cwd: ß.CWD, timeout: 120000 });
        if (!stdout.includes("hmr-start checks passed")) throw new Error("test-hmr-start.sh did not pass:\n" + stdout);
    } catch (e) {
        if (e.stdout) throw new Error("test-hmr-start.sh FAILED:\n" + e.stdout, { cause: e });
        throw e;
    } finally {
        rmSync(scratch, { recursive: true, force: true });
    }
}
