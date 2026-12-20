// @DOC Regression pin for `verify.sh`'s boxed-report rule: a đ header inside the window fails the scan, one before it does not.
/* global ß */
//
// `ß.determinator.mjs` asserted that "a đ report is a failure diagnostic on stderr,
// and verify.sh fails a boot on those". It did not: `đ` writes an uncoloured
// console.error and RED_PATTERN matches only SGR 31/91, so a genuine đ during a boot
// passed verification silently — the framework's highest-signal diagnostic channel
// was invisible to the gate that every other workflow trusts.
//
// BOX_PATTERN closes that, and this pins BOTH branches. The positive one a green run
// would eventually show; the NEGATIVE one it never can — a passing run proves nothing
// about a box before the window being correctly ignored, and getting that wrong would
// make every --no-restart run permanently red after one noisy boot earlier in the
// log's life. `verify.sh --log-scan-check <dir>` runs its own `scan_log` against a
// scratch project.log, planting a header where each case needs one. This test runs
// that check. No application state is touched — the scratch directory is created
// under `runtime/temporary` and removed again.

import { execFile } from "child_process";
import { mkdirSync, mkdtempSync, rmSync } from "fs";
import { promisify } from "util";

const run = promisify(execFile);

export default async function verifyLogScan() {
    const root = ß.CWD || process.cwd();
    const scratchRoot = ß.RUNTIME.temporary;
    mkdirSync(scratchRoot, { recursive: true });
    const scratch = mkdtempSync(scratchRoot + "/log-scan-");
    try {
        const { stdout } = await run("bash", ["@boilerplate/tooling/verify.sh", "--log-scan-check", scratch], { cwd: root, timeout: 60000 });
        if (!stdout.includes("log-scan-check OK")) throw new Error("verify.sh --log-scan-check did not report OK:\n" + stdout);
        // Every case must have RUN — an early `exit 0` before the cases would also
        // print OK, and a silently skipped case is the shape of defect this pins.
        const cases = (stdout.match(/^ {2}ok {3}/gm) || []).length;
        if (cases < 22) throw new Error("verify.sh --log-scan-check reported OK after only " + cases + " case(s):\n" + stdout);
    } catch (e) {
        // execFile rejects on a non-zero exit; the stdout carries which case failed.
        if (e.stdout) throw new Error("verify.sh --log-scan-check FAILED:\n" + e.stdout, { cause: e });
        throw e;
    } finally {
        rmSync(scratch, { recursive: true, force: true });
    }
}
