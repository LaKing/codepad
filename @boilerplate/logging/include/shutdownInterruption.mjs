// @DOC The red loggers' (ß.err, ß.error, ß.try) question to the shutdown coordinator: is this logged failure an expected shutdown interruption (ß.shutdown.interruption, core/shutdown-interruptions.mjs)? A match becomes one notice line instead of a red line and reaches no red-line extender, so the devpanel reporter records no fault.
// Mechanism: the red loggers are fault sinks like đ/Đ (@boilerplate-general/debug-logging), but a caught error
// usually reaches them flattened — `ß.error("x failed: " + e.message)` — so the Error itself is often not among the
// arguments. The coordinator is therefore asked about every object argument first and then about the line's text;
// the participant's classifier decides what it claims (db: its closed-client errors, by class or by the driver's
// sentence, only after its own close began). Not a relative import of debug-logging's helper: core logging loads
// before every collection and may not depend on one.
import { format } from "util";

// null, or the description for the notice. While the coordinator is running this costs one state() call: nothing
// is translated or formatted on the hot path. `translate`: the logger's own flag (ß.error), so the notice reads as
// the red line would have. Fail-soft: a missing or throwing coordinator means "not an interruption".
export function loggedInterruption(args, shutdown, translate = false) {
    try {
        if (typeof shutdown?.interruption !== "function") return null;
        if (typeof shutdown.state === "function" && shutdown.state() === "running") return null;
        if (translate && typeof globalThis.ß?.translateEn === "function") args = globalThis.ß.translateEn(args);
        for (const arg of args) {
            if (arg === null || typeof arg !== "object") continue;
            const claimed = shutdown.interruption(arg);
            if (claimed === null) continue;
            // The caller's own words say which operation was interrupted; the Error's stack would be noise here.
            const words = args.filter((a) => a === null || typeof a !== "object");
            return words.length === 0 ? claimed : claimed + " — " + format(...words);
        }
        return shutdown.interruption(format(...args));
    } catch {
        return null;
    }
}

// Inside a confidential scope only the participant's name is disclosed: the description quotes the caller's text
// and the error's message, either of which may carry payload.
export function interruptionNotice(sink, description, confidential) {
    return "shutdown interruption (" + sink + "): " + (confidential ? description.split(":")[0] + ": [confidential]" : description);
}
