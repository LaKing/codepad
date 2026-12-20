// @DOC Global đ error handler - logs error and continues
/* @DOC 
### Global  determinator `đ` error-handler.
Should the determinator function `đ(err);` receive an error as argument, it will log the error, then execution will continue.
On the other hand the detonator `Đ(err);` will log the error and exit the current process.
Both functions can be part of production-ready code, but encountering them indicates an error.

`đ` never throws, whatever it is given (a null-prototype object, an Error without a stack) and whatever fails
while it reports: a diagnostic that raised an error of its own would replace the fault it was called for.
*/

import * as parser from "./include/error-stack-parser.mjs";
import { describe, faultBox, reportFailure } from "./include/fault-box.mjs";
import { forget, notify, settle, verdict } from "./include/fault-listeners.mjs";
import { err as printError, trace } from "./include/print.mjs";
import { noticeInterruption, shutdownInterruption } from "./include/shutdown-interruption.mjs";

// The call chain that reached đ, from its caller on: the frames of a value that has none of its own, and the
// call site the footer names.
function callChain() {
    const here = new Error();
    Error.captureStackTrace(here, determinator);
    return here;
}

function report(err, args) {
    // Confidential scope (ß.confidential): an exception raised while handling a
    // payload routinely QUOTES it — a JSON parser's message is the canonical case —
    // so the message and every extra argument are replaced by descriptors. FIRST, so
    // the expected-error capture below — which is a sink a test reads — receives the
    // redacted form too.
    //
    // `err.stack` is redacted with them: `stack` is a WRITABLE property, so
    // `err.stack = "Error: <payload>\n    at f (/x.mjs:1:1)"` renders as frames.
    // Inside the scope the frames printed below therefore come from an Error
    // constructed HERE — genuinely source locations, and the chain that reached `đ`
    // is what a diagnosis needs from this call site anyway. The raised error's own
    // frames are the price of that, and it is the owner's stated priority ("a path
    // where an input-derived value can reach a sink IS a blocker").
    const confidential = typeof ß.confidential === "function" && ß.confidential.active();
    const headline = confidential ? ß.confidential.errorText(err) : describe(err);
    if (confidential) args = ß.confidential.redact(args);

    // Expected-error capture: inside a ß.selftest.captureErrors context the
    // report is collected for assertion instead of written to the log (the
    // production call sites stay untouched — suppression is scoped entirely
    // to the capturing async context).
    // Receipt (ß.faultListeners.receipt): the capture array IS the record here, the one the test asserts on, so the
    // fault counts as recorded. Nothing sets logCapture outside ß.selftest.captureErrors (ß.context.mjs), so this
    // acknowledgement never answers for a production fault.
    const capture = typeof ß.context === "function" ? ß.context()?.logCapture : undefined;
    if (Array.isArray(capture)) {
        settle(err, { state: "recorded", by: "selftest-capture", reason: "expected", answers: [] });
        return capture.push({ source: "đ", error: confidential ? new Error(headline) : err, args });
    }

    // An operation interrupted by this process's own shutdown (a participant closed the resource it was using) is
    // expected: one notice, no box, no fault listener (include/shutdown-interruption.mjs).
    const interrupted = shutdownInterruption(err);
    if (interrupted !== null) {
        settle(err, { state: "unrecorded", reason: "shutdown", answers: [] });
        return noticeInterruption(confidential ? interrupted.split(":")[0] + ": " + headline : interrupted, "đ");
    }

    const error = confidential || !(err instanceof Error) ? callChain() : err;

    // Fault listeners (ß.faultListeners): after the redaction and the expected-error capture above, so a
    // listener receives what the box prints and never an expected error. What they answered is the caller's receipt.
    settle(err, verdict(notify("đ", headline, args, error)));

    // Selftest attribution (ß.selftestRoute): the box header carries the running
    // test's key. Tagged, never diverted — a đ report is a failure diagnostic, and
    // `verify.sh` fails a boot on EVERY box header in its window (`BOX_PATTERN`,
    // pinned offline by `--log-scan-check`). Routing one out of the operational log
    // would make a scanner that can no longer see failures.
    //
    // The tag is PROVENANCE, never expectation, and the gate grants it no exemption:
    // an unexpected product đ raised during a selftest is the same silence in a
    // smaller room. An expected error is declared at its source with
    // `ß.selftest.captureErrors()` — the branch above, which collects the report and
    // returns before anything is written. That is the only mechanism this gate
    // honours. The header is UNCOLOURED: `RED_PATTERN` matches SGR 31/91 and never
    // sees one, the gate finds a box by `BOX_PATTERN`.
    const route = typeof ß.selftestRoute === "function" ? ß.selftestRoute() : false;
    const mark = route === false ? "" : "test:" + route.key + " ";
    if (route !== false) ß.selftestRedLines.record(route.key, headline);

    const title = "đeterminate " + mark + ß.THREAD_LOGGING_PREFIX + " " + ß.THREAD + " " + new Date().toLocaleTimeString();
    printError(faultBox({ title, headline, args, error, glyph: "đ", site: parser.first(callChain()) }));

    // A non-Error value has no frames of its own: under DEBUG the whole call chain is printed as well.
    if (ß.DEBUG && !confidential && !(err instanceof Error)) trace(err, determinator);
}

export default function determinator(err, ...args) {
    if (err === null) return err;
    if (err === undefined) return err;
    // The previous đ's receipt goes first: a reused err whose report fails below must read null, never an
    // earlier "recorded" (ß.faultListeners.receipt). forget() cannot throw.
    forget(err);
    try {
        report(err, args);
    } catch (failure) {
        reportFailure("đ", failure, false);
    }
    return err;
}

const global = (0, eval)("this");
global["đ"] = determinator;
