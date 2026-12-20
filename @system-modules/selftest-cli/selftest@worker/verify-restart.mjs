// @DOC Verify restart evidence against the service-control contract without starting an application.
import { execFile } from "node:child_process";
import { promisify } from "node:util";

export default async function () {
    const { stdout } = await promisify(execFile)("bash", ["@boilerplate/tooling/test-verify-restart.sh"], { cwd: ß.CWD });
    if (!stdout.includes("restart evidence checks passed")) throw new Error("Restart evidence matrix did not complete");
}
