// @DOC Configures process signal and error handlers
import { patiently } from "../logging/include/writeLine.mjs";

// đ reports and goes on living, so it does not wait for a log it knows to be full; here the exit follows, and
// the report is the process's last words (logging/include/writeLine.mjs, patiently).
export function bootstrapRejection(reason) {
    try { patiently(() => đ(reason instanceof Error ? reason : new Error("Unhandled rejection during bootstrap"))); }
    finally { process.exit(110); }
}

// Published as ß.PROCESS_CONFIGURATION.MODULE_URL: a selftest's child process, which has no ß, imports this file from it.
export const MODULE_URL = import.meta.url;

export default function () {
    process.setMaxListeners(20);

    // Signals go through the shutdown coordinator (core/shutdown.mjs): the first
    // one starts the phased drain, a second one during it forces the exit. The
    // one-second timer remains only for a process that has no coordinator.
    const signalled = (name) => {
        if (ß.shutdown) return ß.shutdown.signal(name);
        setTimeout(() => process.exit(), 1000);
    };
    process.on("SIGTERM", function sigterm() { signalled("SIGTERM"); });
    process.on("SIGUSR1", function sigusr1() { signalled("SIGUSR1"); });

    process.on("unhandledRejection", bootstrapRejection);

    process.on("uncaughtException", (err, origin) => {
        try { patiently(() => đ(err, origin)); }
        finally { process.exit(111); }
    });
}
