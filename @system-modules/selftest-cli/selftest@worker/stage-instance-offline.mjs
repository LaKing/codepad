// @DOC Pins the dynamic stage instances' logic (stage-instance.sh create/start/stop/destroy/gc, the cap, the golden copy's verify and prune, and how a deployment waits for instances: stage-deploy-guard.sh) offline, against stub systemd and mount commands.
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

// The harness starts nothing: systemd-run, systemctl, mount and umount are stubs that keep unit states as files.
export default async function stageInstanceOffline() {
    mkdirSync(ß.RUNTIME.temporary, { recursive: true });
    const scratch = mkdtempSync(path.join(ß.RUNTIME.temporary, "stage-instance-"));
    try {
        const { stdout } = await promisify(execFile)("bash", ["@boilerplate/tooling/test-stage-instance.sh", scratch], { cwd: ß.CWD, timeout: 120000 });
        if (!stdout.includes("stage-instance checks passed")) throw new Error("test-stage-instance.sh did not pass:\n" + stdout);
    } catch (e) {
        if (e.stdout) throw new Error("test-stage-instance.sh FAILED:\n" + e.stdout, { cause: e });
        throw e;
    } finally {
        rmSync(scratch, { recursive: true, force: true });
    }
}

export const isolated = "The child uses its own base, golden copy and candidate. Its system and mount commands are stubs.";
