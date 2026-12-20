// @DOC Proof of the expected-error contract: the same provoked failure fails the real scan_log undeclared, tagged or not, and leaves it clean under ß.selftest.captureErrors.
//
// A passing test with a real red line and one with a declared error differ only in what reaches the log,
// so the two sides run through the real sinks and the real scanner. The lines go to a scratch file through
// a child (harness/expected-errors-child.mjs), because a real undeclared red line here would land in the
// live project.log and turn every verification red. Nothing touches application state.
/* global ß */
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync } from "node:fs";
import { promisify } from "node:util";

const run = promisify(execFile);
const HARNESS = "@system-modules/selftest-cli/harness/expected-errors-child.mjs";

function provoke(root, mode, file) {
    return new Promise((resolve, reject) => {
        const stderr = openSync(file, "w");
        const child = spawn(process.execPath, [HARNESS, root, mode], { cwd: root, stdio: ["ignore", "pipe", stderr], timeout: 60000 });
        closeSync(stderr);
        let stdout = "";
        child.stdout.on("data", (chunk) => (stdout += chunk));
        child.on("error", reject);
        child.on("close", (code) => {
            if (code === 0) resolve(JSON.parse(stdout));
            else reject(new Error("the " + mode + " child exited " + code + ": " + readFileSync(file, "utf8").slice(0, 500)));
        });
    });
}

// scan_log's own verdict on the file: exit 0 clean, exit 1 errors; anything else is a broken scan.
async function scan(root, file) {
    try {
        const { stdout } = await run("bash", ["@boilerplate/tooling/verify.sh", "--log-scan-file", file], { cwd: root, timeout: 60000 });
        return { code: 0, stdout };
    } catch (e) {
        if (e.code !== 1) throw e;
        return { code: 1, stdout: e.stdout };
    }
}

export default async function expectedErrorsDeclared() {
    const root = ß.CWD || process.cwd();
    mkdirSync(ß.RUNTIME.temporary, { recursive: true });
    const scratch = mkdtempSync(ß.RUNTIME.temporary + "/expected-errors-");
    try {
        const undeclaredLog = scratch + "/undeclared.log";
        const undeclared = await provoke(root, "undeclared", undeclaredLog);
        const undeclaredScan = await scan(root, undeclaredLog);
        assert.equal(undeclared.entry.pass, true, "a red line alone does not fail the test: the scan is the gate");
        assert.deepEqual(undeclared.entry.redLines, ["Error: planted failure", "planted red line"], "the report names what the test let through");
        assert.match(readFileSync(undeclaredLog, "utf8"), /test:probe\/undeclared/, "the box carries the test: tag");
        assert.equal(undeclaredScan.code, 1, "an undeclared, tagged failure fails the scan:\n" + undeclaredScan.stdout);

        const declaredLog = scratch + "/declared.log";
        const declared = await provoke(root, "declared", declaredLog);
        const declaredScan = await scan(root, declaredLog);
        assert.equal(declared.entry.pass, true);
        assert.equal(declared.captured, 2, "the capture received both reports");
        assert.equal(declared.entry.redLines, undefined, "a declared failure is not reported as leaked");
        assert.equal(declaredScan.code, 0, "the same failure declared leaves the scan clean:\n" + declaredScan.stdout);
        assert.match(declaredScan.stdout, /log clean/);

        const outsideLog = scratch + "/outside.log";
        await provoke(root, "outside", outsideLog);
        const outsideScan = await scan(root, outsideLog);
        assert.equal(outsideScan.code, 1, "the same failure outside any test fails the scan:\n" + outsideScan.stdout);

        return ß.selftest.note("undeclared: scan red, 2 red lines attributed; declared: log clean, 2 captured, nothing leaked; outside a test: scan red");
    } finally {
        rmSync(scratch, { recursive: true, force: true });
    }
}
