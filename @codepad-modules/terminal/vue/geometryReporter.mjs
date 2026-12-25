// @DOC Decides what one terminal viewer tells the server about its size, and repeats it until the server accepts it.
// A report can be lost or refused, so it counts only once the server answered it; an unchanged size is then not
// sent again. What is compared is the size this viewer SENT, never the session's negotiated one: a smaller peer
// would otherwise make it repeat its own unchanged size forever.
// Plain JavaScript with no browser import, so selftest@servers/viewer-geometry.mjs runs this code.
const same =(a, b) => a === b || (!!a && !!b && a.cols === b.cols && a.rows === b.rows);

// measure() -> { cols, rows } | null (nobody can see the pane) | undefined (no measurement right now)
// send(size | null, answer): size reports, null withdraws; answer gets the server's response.
export function createGeometryReporter({ measure, send, answerMs = 3000, retryMs = 1000, maxRetryMs = 30000 }) {
    let attached = false;
    let accepted = null; // what the server holds for this viewer: a size, or null for none
    let pending = null; // the latest unanswered message: { size }
    let failures = 0;
    let timer = null;

    function failed(message, wait) {
        if (message !== pending) return; // answered, superseded or stopped
        pending = null;
        accepted = undefined; // unknown: anything differs from it
        clearTimeout(timer);
        timer = setTimeout(attempt, wait);
    }

    function attempt() {
        if (!attached) return;
        const size = measure();
        if (size === undefined) return;
        if (same(size, pending ? pending.size : accepted)) return;
        const message = (pending = { size });
        clearTimeout(timer);
        timer = setTimeout(failed, answerMs, message, 0);
        send(size, (response) => {
            if (message !== pending) return;
            if (!response || response.error) return failed(message, Math.min(retryMs * 2 ** failures++, maxRetryMs));
            clearTimeout(timer);
            pending = null;
            accepted = size;
            failures = 0;
        });
    }

    return {
        attached(size) {
            attached = true;
            accepted = size || null;
            attempt();
        },
        sync() {
            failures = 0;
            attempt();
        },
        stop() {
            attached = false;
            pending = null;
            clearTimeout(timer);
        },
    };
}
