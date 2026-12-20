// @DOC Boot-time frontend dependency VERIFICATION (no resolution, no npm, no registry): the prepared tree in runtime/vue must match the project's frontend lockfile (application-owned `frontend/` when `<project>/frontend/package.json` exists, else the framework's `@vue-modules/vite/frontend`, which must match the project's own vue.sh declarations) and the running Node major. Preparation is `bash @boilerplate/tooling/dependencies.sh install`; re-resolution is `… update frontend`.
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

// The framework's dependency tool is not module code, so it is run as starter.sh runs it before boot:
// `dependencies.mjs verify`, here for the frontend target only. It prints one `ok`/`FAIL` line per target
// and nothing when the project has no frontend; a failure exits 1.
export default async function () {
    const tool = path.join(ß.CWD, "@boilerplate/tooling/dependencies.mjs");
    let output;
    try {
        output = (await run(process.execPath, [tool, "verify", "frontend"], { cwd: ß.CWD })).stdout.trim();
    } catch (error) {
        // Fail this boot step clearly: a missing or stale tree must never be
        // repaired by installing at startup.
        const reason = String(error.stdout || "").trim() + String(error.stderr || "").trim();
        throw new Error("Frontend dependencies are not prepared: " + (reason || error.message), { cause: error });
    }
    if (output) this.ntc("Frontend dependencies verified: " + output);
}
