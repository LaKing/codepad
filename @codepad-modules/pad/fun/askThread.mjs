// @DOC IPC request/response helper. Asks another thread (default: codepad) to run a read in its
// OWN module context — where this.ingress is available — and returns the result over the IPC bus.
// Replaces the context-less queryThread eval for cross-thread reads, so the cross-module access
// happens via this.ingress (dependency edge recorded) instead of the getModuleContext hatch.
let seq = 0;
const pending = new Map();
let wired = false;

// Register the single reply handler lazily (first call), after ß.on is available.
function ensureWired() {
    if (wired) return;
    wired = true;
    ß.on("pad:reply", ({ id, result, error }) => {
        const entry = pending.get(id);
        if (!entry) return; // unknown / already timed-out id
        pending.delete(id);
        clearTimeout(entry.timer);
        if (error) entry.reject(new Error(error));
        else entry.resolve(result);
    });
}

/**
 * @param {string} kind - read kind understood by the target thread's pad:request handler
 * @param {object} [payload] - structured arguments (no string interpolation / escaping needed)
 * @param {string} [thread="codepad"] - thread that owns the live state
 * @returns {Promise<any>} the structured result (already deserialized by the IPC layer)
 */
export default function askThread(kind, payload = {}, thread = "codepad") {
    ensureWired();
    const id = ß.THREAD + ":" + ++seq;
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            if (pending.delete(id)) reject(new Error(`pad:request(${kind}) to ${thread} thread timed out`));
        }, 5000);
        pending.set(id, { resolve, reject, timer });
        ß.to(thread).emit("pad:request", { id, from: ß.THREAD, kind, payload });
    });
}
