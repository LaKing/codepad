// @DOC The module's one way to the process log: every sink here writes through the kernel's line writer (ß.LOGGING.writeLine), never through console.
// console.* queues what a full log pipe did not take, and process.exit() discards that queue: a report printed just
// before an exit was lost exactly when the log was busy (@boilerplate/logging/include/writeLine.mjs). The writer
// is synchronous, never throws, and is the point where selftests observe output (ß.LOGGING.captureLines).
//
// ß.LOGGING is read at call time, not at import: a selftest's child process imports these files first and
// builds its ß afterwards.
import { format } from "node:util";

// stdout: authoring output (Ł, ß.checkpoint, ß.ansiLink).
export function out(text) {
    return ß.LOGGING.writeLine(1, text);
}

// stderr: fault reports and traces.
export function err(text) {
    return ß.LOGGING.writeLine(2, text);
}

// The report before a process.exit: the writer waits for a full pipe once more, even one it already gave up on,
// because nothing after these lines can be slowed down.
export function lastWords(text, fd = 2) {
    return ß.LOGGING.writeLine(fd, text, true);
}

// Runs fn with every line it writes treated as last words: for a report an exit follows.
export function patiently(fn) {
    return ß.LOGGING.patiently(fn);
}

// What console.trace(value) prints: "Trace: <value>" and the stack from the caller of `from` on. Nothing inside a
// confidential scope (ß.confidential): a raw stack carries function names, which are writable text, and the value.
export function trace(value, from = trace) {
    if (typeof ß.confidential === "function" && ß.confidential.active()) return false;
    const here = new Error(format(value));
    here.name = "Trace";
    Error.captureStackTrace(here, from);
    return err(here.stack);
}
