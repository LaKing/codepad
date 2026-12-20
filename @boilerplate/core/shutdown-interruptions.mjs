// @DOC Shutdown interruptions: the registry behind ß.shutdown.classifyInterruption / ß.shutdown.interruption. A participant that closes a resource (db closes its MongoClient) registers a predicate recognising the errors its OWN close causes in work still running; the fault sinks (đ, Đ, the unhandled-rejection trap in @boilerplate-general/debug-logging) ask interruption(err) and log a match as one notice instead of a red fault.
// Mechanism: core owns the state (no answer while the coordinator is running), the participant owns the error's
// identity. A predicate is expected to check its own "I started closing" flag too: the state alone would also
// downgrade a genuine fault that merely happened during a shutdown.
// The question is an Error, or the text of a red log line: the red loggers (@boilerplate/logging) also ask with the
// formatted line, because a caught error is usually re-logged flattened to its message. A predicate that does not
// recognise text simply answers false for a string.

function describe(err) {
    if (typeof err === "string") return err;
    try {
        return (err?.name || "Error") + ": " + (err?.message ?? String(err));
    } catch {
        return Object.prototype.toString.call(err);
    }
}

export function createInterruptionRegistry({ state = () => "running" } = {}) {
    const classifiers = new Map();
    return {
        classifyInterruption(name, predicate) {
            if (typeof predicate !== "function") throw new TypeError("shutdown interruption classifier must be a function");
            classifiers.set(name, predicate);
            return () => classifiers.delete(name);
        },
        // null, or "<participant>: <ErrorName>: <message>" for the notice line.
        interruption(err) {
            if (err === null || err === undefined || state() === "running") return null;
            for (const [name, predicate] of classifiers) {
                try {
                    if (predicate(err)) return name + ": " + describe(err);
                } catch {
                    // a classifier that throws does not recognise the error
                }
            }
            return null;
        },
    };
}
