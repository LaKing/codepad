// @DOC The fault sinks' one question to the shutdown coordinator: is this error an expected shutdown interruption (ß.shutdown.interruption, core/shutdown-interruptions.mjs)? A match is logged as one notice line instead of a red box, and reaches no fault listener.
// đ, Đ and the unhandled-rejection trap all ask here, so the rule cannot differ between them. The coordinator
// answers null while the process is running and for errors no participant claims, so outside a shutdown every
// sink behaves exactly as before. Fail-soft: a coordinator that is missing or throws means "not an interruption".
import { out } from "./print.mjs";

export function shutdownInterruption(err, shutdown = globalThis.ß?.shutdown) {
    try {
        return typeof shutdown?.interruption === "function" ? shutdown.interruption(err) : null;
    } catch {
        return null;
    }
}

export function noticeInterruption(description, sink) {
    const line = "shutdown interruption (" + sink + "): " + description;
    if (typeof globalThis.ß?.ntc === "function") return globalThis.ß.ntc(line);
    // A process without the loggers (a selftest's child with a minimal ß).
    out(line);
}
