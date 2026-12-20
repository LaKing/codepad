// @DOC The kernel's own lines — the master's, and a thread's where no logger exists or applies — written through the log line writer, formatted as console formats them.
// The kernel does not write with console.*: its stream queues what a full log pipe did not take and process.exit()
// discards that queue, so a FATAL line before an exit was lost exactly when the log was busy; and opening the
// stream is what switches the shared log pipe to non-blocking for every process (include/writeLine.mjs). ESLint
// refuses console in the kernel (tooling/eslint.config.mjs).
import { format } from "node:util";
import { patiently, writeLine } from "./writeLine.mjs";

// stdout.
export function out(...args) {
    return writeLine(1, format(...args));
}

// stderr.
export function error(...args) {
    return writeLine(2, format(...args));
}

// stderr, before a process.exit: the writer waits for a full pipe once more.
export function lastWords(...args) {
    return writeLine(2, format(...args), true);
}

// For a report by a sink that otherwise goes on living (đ, a logger) at a site that exits right after it:
// print.patiently(() => đ(err)) makes the report last words too.
export { patiently };

// The console-shaped default of the master's parts that take their log as an argument (core/thread-supervisor.mjs,
// core/master-shutdown.mjs, core/port-plan.mjs, core/give-up-record.mjs).
export const lines = Object.freeze({ log: out, error, warn: error });
