// @DOC Regression pin for `verify.sh`'s selftest-sink crash scan: the window must cover the file the run actually produced.
/* global ß */
//
// Diverting test output to `runtime/log/<run>/threads/<starter>.<thread>/<attempt>/tests.log` moved one class of line out
// of the file `verify.sh` scans, and `scan_sinks` is the compensation for exactly
// that. It shipped blind: the offsets were recorded BEFORE the restart, while the
// sink belongs to ONE process — `starter.sh` deletes `var/*/*.log` at master start
// and `makeLogger` opens the file with "w" on the process's first test line, so the
// scan tailed a fresh file from the previous run's line count and read nothing.
// "selftest sinks clean" was printed over an empty window (F-11.codex.1,
// F-11.fable.1, F-11.opus.1).
//
// A bash windowing rule cannot be pinned from inside the framework, so `verify.sh`
// exposes `--sink-window-check <dir>`: it runs its OWN `record_sink_offsets` /
// `sink_window` / `scan_sinks` against a scratch directory, planting a crash marker
// where each mode really puts one, and exits non-zero if any verdict is wrong. This
// test runs that check. No application state is touched — the scratch directory is
// created under `runtime/temporary` and removed again.

import { execFile } from "child_process";
import { mkdirSync, mkdtempSync, rmSync } from "fs";
import { promisify } from "util";

const run = promisify(execFile);

export default async function verifySinkWindow() {
    const root = ß.CWD || process.cwd();
    const scratchRoot = ß.RUNTIME.temporary;
    mkdirSync(scratchRoot, { recursive: true });
    const scratch = mkdtempSync(scratchRoot + "/sink-window-");
    try {
        const { stdout } = await run("bash", ["@boilerplate/tooling/verify.sh", "--sink-window-check", scratch], { cwd: root, timeout: 60000 });
        if (!stdout.includes("sink-window-check OK")) throw new Error("verify.sh --sink-window-check did not report OK:\n" + stdout);
        // Every case must have RUN — an early `exit 0` before the cases would also
        // print OK, and a silently skipped case is the shape of defect this pins.
        const cases = (stdout.match(/^ {2}ok {3}/gm) || []).length;
        if (cases < 7) throw new Error("verify.sh --sink-window-check reported OK after only " + cases + " case(s):\n" + stdout);
    } catch (e) {
        // execFile rejects on a non-zero exit; the stdout carries which case failed.
        if (e.stdout) throw new Error("verify.sh --sink-window-check FAILED:\n" + e.stdout, { cause: e });
        throw e;
    } finally {
        rmSync(scratch, { recursive: true, force: true });
    }
}
