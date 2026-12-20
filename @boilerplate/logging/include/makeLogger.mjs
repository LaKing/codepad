// @DOC Shared logger factory — the single implementation behind ß.log / msg / ntc /
// message / notice / err / error / debug. Each ß.<name>.mjs is a thin wrapper that passes its own
// colour, fd, translate flag, returnsError flag, and its OWN extenders array. Keeping the extenders
// array per-file preserves the separate registerExtender registries that log-databases and
// log-notifications attach per logger (Loggers[label].registerExtender).
//
// NOT a ß.*.mjs file, so the core-loader (which only allocates files matching /^ß\..*\.mjs$/) ignores
// it — it is a private within-directory helper for the logging bootstrap files.
import { format } from "util";
import { writeSync, openSync, mkdirSync } from "fs";
import { interruptionNotice, loggedInterruption } from "./shutdownInterruption.mjs";
import { writeLine } from "./writeLine.mjs";

const $CLEAR = "\x1b[0m";

// Per-thread selftest sink. Opened on the first test line and held for the
// thread's lifetime; `ß.BPLOG` is the existing per-thread directory
// (boot.log lives there). Any failure to open falls back to the ordinary
// stream and is never retried — logging must neither throw nor lose a line.
//
// TRUNCATING ("w", not "a"): the file is opened once per PROCESS, so every
// thread restart starts a fresh test log and one boot's file holds exactly one
// boot's tests. Appending forever grew a half-megabyte of stale runs that no
// reader could window, and made `verify.sh`'s crash scan over this file report
// hits from a boot that is no longer running. Repeated CLI `selftest` runs
// inside one thread lifetime still append to the same open fd — a dev artifact,
// and the same one the run’s `project.log` has.
let testFd;
let testFdUnavailable = false;
let sinkFailureReported = false;
function selftestSink() {
    if (testFd !== undefined) return testFd;
    if (testFdUnavailable) return undefined;
    try {
        const directory = ß.BPLOG || process.env.BPLOG;
        mkdirSync(directory, { recursive: true });
        testFd = openSync(directory + "/tests.log", "w");
        return testFd;
    } catch {
        testFdUnavailable = true;
        return undefined;
    }
}

// A write can fail long after the open succeeded — ENOSPC, EIO, a closed fd. That
// must not throw through a logger call: the caller logging a line is never
// prepared to handle a logging failure, and the line itself must not be lost.
// Returns false when the sink is gone, and the caller falls back to the ordinary
// (tagged) stream, so attribution survives the degradation. The failure is
// reported ONCE, and only after the sink has been disabled, so the report itself
// cannot re-enter the failing path.
function writeToSelftestSink(sink, line) {
    try {
        writeSync(sink, line + "\n");
        return true;
    } catch (e) {
        testFd = undefined;
        testFdUnavailable = true;
        if (!sinkFailureReported) {
            sinkFailureReported = true;
            if (typeof ß.ntc === "function")
                ß.ntc(
                    "selftest log sink write failed (" +
                        (e && e.message ? e.message : String(e)) +
                        ") — test output falls back to the operational log for the rest of this process",
                );
        }
        return false;
    }
}

function isObject(i) {
    return Object.prototype.toString.call(i) === "[object Object]";
}

function writeNotice(context, line) {
    if (typeof ß.ntc === "function") return ß.ntc.call(context, line);
    writeLine(1, line);
}

// `name` labels the shutdown-interruption notice. `shutdown` and `notice` are seams for the selftest that drives a
// red logger through a coordinator of its own (db/selftest@worker/shutdown-interruption-relog.mjs, via ß.LOGGING).
export function makeLogger({ color, fd = 1, translate = false, returnsError = false, extenders = [], name = "logger", shutdown = () => globalThis.ß?.shutdown, notice = writeNotice }) {
    return function logger(...args) {
        const context = isObject(this) && this !== ß ? this : {};

        // A red line caused by this process's own shutdown close (include/shutdownInterruption.mjs) is asked about
        // on the RAW arguments, before the redaction below turns an Error into a descriptor.
        const interrupted = fd === 2 ? loggedInterruption(args, shutdown(), translate) : null;

        // Confidential scope (ß.confidential): every argument becomes a descriptor
        // unless the caller explicitly marked it disclosable. This is the OUTERMOST
        // transform — before the expected-error capture below and before the
        // extenders (log-databases persistence, log-notifications browser
        // forwarding), because each of those is a logging sink in its own right.
        // The `context` prefix (module/channel/tree/…) is dropped rather than
        // described: the disclosable metadata record carries the operation identity.
        //
        // Outside the scope a `literal()` box is rendered as its text by the same
        // transform point, so translation (`translateEn` would rebuild the frozen box
        // as `{}`) and the extenders see the line the scope would have produced.
        let confidential = false;
        if (typeof ß.confidential === "function" && ß.confidential.active()) {
            confidential = true;
            args = ß.confidential.redact(args);
        } else if (typeof ß.confidential === "function") {
            args = ß.confidential.unbox(args);
        }

        // An expected shutdown interruption is not a red line: one notice, no extender (the devpanel reporter
        // records nothing), no selftest red-line record. Ahead of the expected-error capture too, so a test that
        // captures errors sees an interruption as "no error-level line".
        if (interrupted !== null) {
            notice(context, interruptionNotice(name, interrupted, confidential));
            if (returnsError) return new Error(format(...args));
            return;
        }

        // Expected-error capture: inside a ß.selftest.captureErrors context,
        // red (stderr) lines are collected for assertion instead of written —
        // and the extenders are skipped too, so an expected error never
        // masquerades as an operational one anywhere.
        if (fd === 2 && typeof ß.context === "function") {
            const capture = ß.context()?.logCapture;
            if (Array.isArray(capture)) {
                capture.push({ source: "logger", args });
                if (returnsError) return new Error(format(...args));
                return;
            }
        }

        // Selftest output is TEST output: a line produced inside a registered
        // selftest is written to the thread's own tests.log instead of the
        // operational log. The decision comes from ß.selftestRoute — the one
        // decision function the whole closed set of sinks asks; the marker behind
        // it is set by ß.selftest.run and carried across context switches and
        // privilege elevation by ß.context.
        //
        // TWO EXCEPTIONS, and both are constraints of the goal rather than taste:
        //
        //   • fd 2 (err/error) is NEVER diverted. `verify.sh` fails a boot on a red
        //     line in the run’s `project.log`; a red produced inside a test that landed in
        //     tests.log would be invisible to that scan, which is a scanner that can
        //     no longer see failures — a regression, not a cleanup. Reds stay where
        //     they are and gain the test key in their prefix, so an unexpected red
        //     inside a test is still a visible, attributable failure. (An EXPECTED
        //     red is a different mechanism: ß.selftest.captureErrors, above.)
        //
        //   • a PROBE line (ß.selftest.probe) goes to the operational destination
        //     tagged, never to the sink: a test that asserts on where a line lands
        //     must be able to reach the real destination without shedding its
        //     attribution.
        //
        // The EXTENDERS still run. Diverting them too was tried and reverted: three
        // selftests legitimately assert on extender behaviour — log-databases
        // persistence (`log-databases/principal-routing`), log-notifications socket
        // delivery (`socketio/notice-single-delivery`) and the confidential path
        // (`assistant/confidential-tool-logging`) — and skipping them fails all
        // three. Whether a test line belongs in `system.logs` is answered by
        // log-databases itself (it persists probes and skips the rest), not here.
        const route = typeof ß.selftestRoute === "function" ? ß.selftestRoute() : false;
        const divert = route !== false && route.probe !== true && fd !== 2;
        if (fd === 2 && route !== false && typeof ß.selftestRedLines === "object") ß.selftestRedLines.record(route.key, format(...args));

        for (const extender of extenders) {
            const e = extender.call(context, ...args);
            if (e) args.push(e);
        }

        const pre = confidential
            ? ["[confidential]"]
            : Object.keys(context)
                  .map((i) => [i + ":", context[i]])
                  .flat();

        if (translate && ß.translateEn) args = ß.translateEn(args);

        // The test key is added at the WRITE layer, after the extenders have run on
        // the caller's unmodified argument list: an extender that composes a row
        // from the arguments (log-databases builds `name` from them, and
        // `principal-routing` asserts on that value) must never see the tag.
        const mark = route === false ? [] : ["test:", route.key];

        if (divert) {
            const sink = selftestSink();
            if (sink !== undefined) {
                const testLine = format(color, ß.THREAD_LOGGING_PREFIX || ß.THREAD, ...mark, ...pre, "➤", ...args, $CLEAR);
                if (writeToSelftestSink(sink, testLine)) {
                    if (returnsError) return new Error(format(...pre, ...args));
                    return;
                }
            }
            // Sink unavailable, or its write failed: degrade to the ordinary stream
            // rather than lose the line. Attribution survives in the prefix.
        }

        const line = format(color, ß.THREAD_LOGGING_PREFIX || ß.THREAD, ...mark, ...pre, "➤", ...args, $CLEAR);
        // Never throws and never blocks without bound, whatever the mode of the shared log pipe (include/writeLine.mjs).
        writeLine(fd, line);

        // err/error compose: return an Error carrying the formatted text
        // so `throw ß.err(...)` / `return ß.error(...)` surface a real message.
        if (returnsError) return new Error(format(...pre, ...args));
    };
}
