// @DOC Applies a negotiated terminal geometry in xterm's write order, not ahead of it.
// terminal.write() only queues: xterm parses the queue later, in order, and runs each write's callback
// right after that write. terminal.resize() acts at once. Called directly, a resize would overtake output
// still in the queue — the attach snapshot, or live chunks the program produced for the old size — and
// that output would then be parsed at the new size. An empty write puts the resize at the queue's tail:
// everything written before it is parsed at the old size, everything written after it at the new one.
// Plain JavaScript with no browser import, so selftest@servers/terminal-resize-order.mjs runs this code.
export function resizeInOrder(terminal, cols, rows, done) {
    terminal.write("", () => {
        terminal.resize(cols, rows);
        if (done) done();
    });
}
