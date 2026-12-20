// @DOC Registers global handler for unhandled promise rejections; exposes markNonFatal/isNonFatal, classify and evalScope
import { AsyncLocalStorage } from "node:async_hooks";
import * as parser from "./include/error-stack-parser.mjs";
import { describe, faultBox, reportFailure } from "./include/fault-box.mjs";
import { notify } from "./include/fault-listeners.mjs";
import { lastWords } from "./include/print.mjs";
import { noticeInterruption, shutdownInterruption } from "./include/shutdown-interruption.mjs";

const RED = "\x1b[31m";
const CLEAR = "\x1b[0m";

// Closure-private Symbol — never exposed as a value. The only way to tag an
// error as non-fatal is to call ß.unhandledRejection.markNonFatal(err, msg),
// which keeps the marker registry-free and unforgeable from user code (e.g.
// admin-authored vmFunctions cannot tag their own thrown errors to suppress
// the unhandledRejection logger).
const NON_FATAL = Symbol("ß.unhandledRejection:non-fatal");

function markNonFatal(err, message) {
    if (!err || typeof err !== "object") return err;
    err[NON_FATAL] = message !== null && message !== undefined ? String(message) : (err.message || "non-fatal");
    return err;
}

function isNonFatal(err) {
    return !!(err && typeof err === "object" && err[NON_FATAL] !== null && err[NON_FATAL] !== undefined);
}

// Eval origin: ß.eval runs operator code inside evalScope(origin, fn). A promise that code leaves floating
// rejects after the eval returned; Node calls the handler below in the async context where the rejected
// promise was CREATED, so the origin is still readable there. Its own storage, not a ß.context key: the CLI's
// --system / --user modes switch ß.context (runAsSystem builds a fresh store), and a switch must not drop it.
// A dropped mark fails safe: the rejection is fatal, as before. A promise created outside the eval stays fatal
// even when eval code rejects it: it belongs to its creator.
const EVAL_ORIGIN = new AsyncLocalStorage({ name: "ß.unhandledRejection:eval", defaultValue: null });

function evalScope(origin, fn) {
    return EVAL_ORIGIN.run(String(origin), fn);
}

// The rejection policy, read-only: what the handler would do with `reason` in the current async context.
// The non-fatal test is the handler's own, a TRUTHY marker — not isNonFatal(), which also accepts an empty
// marker: `markNonFatal(err, "")` has always been fatal here, and stays so.
// `shutdown` is injectable for the selftest; production reads the thread's coordinator.
function classify(reason, shutdown = globalThis.ß?.shutdown) {
    // A rejection caused by this process's own shutdown close (include/shutdown-interruption.mjs): a notice, no exit.
    const interrupted = shutdownInterruption(reason, shutdown);
    if (interrupted !== null) return { kind: "shutdown-interruption", fatal: false, description: interrupted };
    if (reason && reason[NON_FATAL]) return { kind: "non-fatal", fatal: false };
    const origin = EVAL_ORIGIN.getStore();
    if (origin !== null && origin !== undefined) return { kind: "eval", fatal: false, origin };
    return { kind: "fatal", fatal: true };
}

// What the trap does with one rejection. Returns true when the process must exit (110).
function handle(reason, promise) {
    const verdict = classify(reason);
    if (verdict.kind === "shutdown-interruption") {
        noticeInterruption(verdict.description, "unhandledRejection");
        return false;
    }
    if (verdict.kind === "non-fatal") {
        ß.ntc("ß.unhandledRejection:non-fatal", reason[NON_FATAL]);
        return false;
    }

    // Eval-originated: one đ box (log and continue), which keeps đ's redaction, selftest capture and
    // fault-listener category "error" instead of "crash". đ never throws.
    if (verdict.kind === "eval") {
        đ(reason instanceof Error ? reason : new Error("non-Error rejection: " + describe(reason)), "unhandledRejection from " + verdict.origin + " — thread kept running");
        return false;
    }

    // Confidential scope (ß.confidential): a rejection raised inside the scope keeps its async context, and
    // both the interpolated `reason` and its WRITABLE `.stack` are input-controlled — so the headline becomes a
    // literal and the frames come from an Error constructed here. A reason that carries no stack (null, a
    // string, a null-prototype object) has no frames: the box lists none.
    const confidential = typeof ß.confidential === "function" && ß.confidential.active();
    const headline = confidential ? ß.confidential.errorText(reason) : describe(reason);
    const source = confidential ? new Error() : reason;

    // Fault listeners (ß.faultListeners), for ANY reason and before the box.
    notify("unhandledRejection", headline, [], !confidential && typeof reason?.stack === "string" ? reason : new Error());

    // Selftest attribution (ß.selftestRoute): tagged, never diverted. The handler DOES retain the rejecting
    // promise's async context — the `ß.confidential.active()` read above depends on exactly that — so the tag
    // lands whenever the rejection was raised inside a test. Diverting it is out of the question either way:
    // this is a fatal report (exit 110) and an unhandled rejection is a genuine defect whatever provoked it,
    // so it stays operational and visible.
    const route = typeof ß.selftestRoute === "function" ? ß.selftestRoute() : false;
    const mark = route === false ? "" : "test:" + route.key + " ";

    // Red: verify.sh's BOX_PATTERN knows only đ's and Đ's headers, and the red logger line below can be dropped
    // by a log that fills up after the box — the box must be a finding by itself.
    const title = RED + "ON unhandledRejection " + mark + ß.THREAD_LOGGING_PREFIX + " " + new Date().toLocaleTimeString() + CLEAR;
    lastWords(faultBox({ title, headline, error: source, glyph: "", site: parser.first(source) ?? "(no stack)" }));

    // The logger line, for the extenders (log-databases, notifications), which never see the box.
    ß.err("Unhandled Rejection at:", promise);
    ß.log("EXIT ERROR 110 (unhandledRejection) \n");
    return true;
}

export default function () {
    // The bootstrap handler core installed before any module loaded (core/process-configuration.mjs).
    process.off("unhandledRejection", ß.PROCESS_CONFIGURATION.bootstrapRejection);
    // Synchronous, and the exit does not depend on the report: an async handler that threw would itself be an
    // unhandled rejection, and one that threw before its exit would leave the process running after a fault.
    process.on("unhandledRejection", function (reason = new Error("Unknown error"), promise) {
        let fatal = true;
        try {
            fatal = handle(reason, promise);
        } catch (failure) {
            reportFailure("unhandledRejection", failure);
        }
        if (fatal) process.exit(110);
    });

    return { markNonFatal, isNonFatal, classify, evalScope };
}
