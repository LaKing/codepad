// @DOC Global Đ error handler - logs error and exits process
/* @DOC 
### Global detonator `Đ` error-handler.
Should the determinator function `đ(err);` receive an error as argument, it will log the error, then execution will continue.
On the other hand the detonator `Đ(err);` will log the error and exit the current process.
Both functions can be part of production-ready code, but encountering them indicates an error.

`Đ` always ends the process when it is given a value: a report that fails (a renderer, a listener, ß itself) is
said in one line and the exit follows all the same. Its report is the process's last words, so it is written
synchronously and waits for a busy log (`include/print.mjs` `lastWords`).
*/
import * as parser from "./include/error-stack-parser.mjs";
import { describe, faultBox, reportFailure } from "./include/fault-box.mjs";
import { notify } from "./include/fault-listeners.mjs";
import { lastWords, trace } from "./include/print.mjs";
import { noticeInterruption, shutdownInterruption } from "./include/shutdown-interruption.mjs";

// The call chain that reached Đ, from its caller on (see ß.determinator.mjs).
function callChain() {
    const here = new Error();
    Error.captureStackTrace(here, detonator);
    return here;
}

// Returns true when the exit is the shutdown coordinator's, false when it is Đ's own (101).
function report(err, args) {
    // Same rule as `đ` (see ß.determinator.mjs): inside a `ß.confidential` scope the
    // message, the extra arguments AND the raised error's stack are all
    // input-controlled, so the frames printed come from an Error constructed here.
    const confidential = typeof ß.confidential === "function" && ß.confidential.active();
    const headline = confidential ? ß.confidential.errorText(err) : describe(err);
    if (confidential) args = ß.confidential.redact(args);

    // A shutdown interruption (include/shutdown-interruption.mjs) is no detonation: the process is already leaving
    // and the resource is closed by design. One notice, then the coordinator's exit with the REQUESTED code, not 101.
    const interrupted = shutdownInterruption(err);
    if (interrupted !== null) {
        noticeInterruption(confidential ? interrupted.split(":")[0] + ": " + headline : interrupted, "Đ");
        ß.shutdown.force();
        return true;
    }

    const error = confidential || !(err instanceof Error) ? callChain() : err;

    // Fault listeners (ß.faultListeners): synchronous, before the exit, so a listener that records to disk
    // (devpanel-reporter) keeps the fault for another thread or the next boot to deliver.
    notify("Đ", headline, args, error);

    // Selftest attribution (ß.selftestRoute): same rule as `đ` (ß.determinator.mjs)
    // — the box header and the EXIT line carry the running test's key, TAGGED, never
    // diverted, so a deliberate `Đ` from a test is tellable from a production detonation.
    const route = typeof ß.selftestRoute === "function" ? ß.selftestRoute() : false;
    const mark = route === false ? "" : "test:" + route.key + " ";

    const title = "ĐETONATE " + mark + ß.THREAD + " " + new Date().toLocaleTimeString();
    lastWords(faultBox({ title, headline, args, error, glyph: "Đ", site: parser.first(callChain()) }));
    if (ß.DEBUG && !confidential) trace(err, detonator);
    lastWords("ĐETONATE EXIT " + mark + ß.THREAD, 1);
    return false;
}

export default function detonator(err, ...args) {
    if (err === null) return err;
    if (err === undefined) return err;
    let coordinated = false;
    try {
        coordinated = report(err, args);
    } catch (failure) {
        reportFailure("Đ", failure);
    }
    if (coordinated) return err;
    process.exit(101);
}

const global = (0, eval)("this");
global["Đ"] = detonator;
