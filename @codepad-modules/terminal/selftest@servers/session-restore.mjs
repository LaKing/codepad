// @DOC Regression test for the attach payload of store@servers/TerminalSessions.mjs — that a re-attaching
// viewer gets the screen snapshot of the session (not a raw output tail), taken at the version it is told,
// at the session's negotiated size. After more output than the old 100000-char tail held, with the
// alternate screen, a hidden cursor, bracketed paste and application cursor keys switched on before it,
// a fresh headless xterm fed the payload has all four, and the payload carries no lone surrogate.
//
// The snapshot itself — boundaries, modes, saved cursor, unfinished sequences, equivalence with a viewer
// attached all along — is covered in depth by selftest@servers/terminal-restore.mjs, without a PTY. This
// one proves the wiring: PTY output reaches the screen copy, a negotiated resize reaches it, and attach,
// getOrCreate and pull all hand it out.
//
// Safe on a live thread: the fixture workspace name is randomised; the PTY is a throwaway script under
// os.tmpdir() that prints a fixture file once and then sleeps; the viewer ids are randomised and never
// enter ß.io; the session is destroyed and the temp directory removed in the epilogue.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import headless from "@xterm/headless";
import unicode11 from "@xterm/addon-unicode11";
import * as TerminalSessions from "../store@servers/TerminalSessions.mjs";

const { Terminal } = headless;
const { Unicode11Addon } = unicode11;

function assert(condition, message) {
    if (!condition) throw new Error("session-restore: " + message);
}

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

async function restored(result) {
    const term = new Terminal({ cols: result.cols, rows: result.rows, scrollback: 10000, allowProposedApi: true, logLevel: "off" });
    term.loadAddon(new Unicode11Addon());
    term.unicode.activeVersion = "11";
    await new Promise((resolve) => term.write(result.output, resolve));
    return term;
}

export default async function () {
    const workspace = "selftest-restore-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
    const sessionId = workspace + ":term:1";
    const viewerA = workspace + "-viewer-a";
    const viewerB = workspace + "-viewer-b";
    const done = workspace + "-done";

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "codepad-restore-"));
    let output = "\x1b[?1049h\x1b[?25l\x1b[?2004h\x1b[?1h";
    for (let i = 0; output.length < 150000; i++) {
        output += `\x1b[38;2;9;${i % 255};9m${i} 😀✅ é\x1b[1mbold\x1b[0m\x1b]8;;http://h/${i}\x1b\\link\x1b]8;;\x1b\\\r\n`;
    }
    // The last thing printed names the fixture as the session's title, which is how the test knows the
    // PTY has delivered everything.
    output += `\x1b]0;${done}\x07`;
    fs.writeFileSync(path.join(dir, "output"), output);
    const script = path.join(dir, "print.sh");
    fs.writeFileSync(script, `#!/bin/sh\ncat '${path.join(dir, "output")}'\nexec sleep 600\n`, { mode: 0o755 });

    try {
        const created = TerminalSessions.getOrCreate({ sessionId, shell: script, cols: 100, rows: 30, sid: viewerA });
        assert(!created.error, "the fixture session was not created: " + created.error);

        for (let waited = 0; TerminalSessions.get(sessionId)?.title !== done; waited += 50) {
            assert(waited < 20000, "the fixture output did not arrive within 20 s");
            await new Promise((resolve) => setTimeout(resolve, 50));
        }

        // --- a re-attaching viewer gets the snapshot, at the version it is told ----------------------
        const attached = TerminalSessions.attach(sessionId, viewerB);
        assert(!attached.error, "attach failed: " + attached.error);
        assert(attached.version === TerminalSessions.get(sessionId).version, "attach reported another version than the session's");
        assert(attached.output.length < output.length / 4, `the payload is ${attached.output.length} chars — a raw tail, not a snapshot`);
        assert(!LONE_SURROGATE.test(attached.output), "the payload contains a lone surrogate");
        assert(attached.output.charCodeAt(0) === 0x1b || attached.output.charCodeAt(0) >= 0x20, "the payload starts with a control character");

        const viewer = await restored(attached);
        assert(viewer.buffer.active.type === "alternate", "the alternate screen was lost");
        assert(viewer._core.coreService.isCursorHidden === true, "the hidden cursor was lost");
        assert(viewer.modes.bracketedPasteMode === true, "bracketed paste was lost");
        assert(viewer.modes.applicationCursorKeysMode === true, "application cursor keys were lost");
        viewer.dispose();

        // --- the copy follows the negotiated size ------------------------------------------------------
        const reported = await TerminalSessions.reportGeometry(sessionId, viewerB, 60, 20);
        assert(reported.cols === 60 && reported.rows === 20, `negotiation gave ${reported.cols}x${reported.rows}`);
        const pulled = TerminalSessions.pullOutput(sessionId, 0);
        const again = TerminalSessions.attach(sessionId, viewerB);
        assert(again.cols === 60 && again.rows === 20, "attach did not report the negotiated size");
        assert(pulled.output === again.output, "pull and attach hand out different payloads");
        const resized = await restored(again);
        assert(resized.buffer.active.type === "alternate", "the alternate screen was lost after the resize");
        resized.dispose();
    } finally {
        TerminalSessions.destroy(sessionId);
        fs.rmSync(dir, { recursive: true, force: true });
    }

    assert(TerminalSessions.get(sessionId) === null, "the fixture session was not cleaned up");
}
