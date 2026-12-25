// @DOC Regression test: a full-screen program that is busy while the height shrinks and comes back fills the screen again.
// The program is a real one on a real PTY: it draws every row, and redraws when Node tells it that its size changed
// (SIGWINCH and a size different from the one it knew). While busy its event loop is blocked, so it wakes up to the
// size it already knew. Compared are the visible viewer, fed by the store's broadcasts, the server's attach snapshot
// and what the program itself says its size is. Only the store's API is used, so it runs on any version. The cases
// run side by side, each with its own session, because every one waits out the store's NUDGE_MS.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import headless from "@xterm/headless";
import * as store from "../store@servers/TerminalSessions.mjs";
import { resizeInOrder } from "../vue/resizeInOrder.mjs";

const { Terminal } = headless;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const COLS = 100, ROWS = 40;
const HOLD = store.RESIZE_SETTLE_MS + 100; // each size really reaches the PTY

// Input: b = blocked until the gate file exists, c = the same but writing all the time, s = say the size, q = quit.
const PROGRAM = `
import fs from "node:fs";
const out = process.stdout, pause = new Int32Array(new SharedArrayBuffer(4));
const draw = () => {
    let s = "\\x1b[2J";
    for (let y = 1; y <= out.rows; y++) s += "\\x1b[" + y + ";1H" + y + " of " + out.columns + "x" + out.rows;
    out.write(s + "\\x1b[1;1H");
};
if (process.argv[3] === "alt") out.write("\\x1b[?1049h");
process.stdin.setRawMode(true);
process.stdin.on("data", (d) => {
    for (const c of String(d)) {
        if (c === "q") process.exit(0);
        if (c === "s") out.write("\\x1b]0;size " + out.getWindowSize().join("x") + "\\x07");
        if (c === "b" || c === "c") {
            fs.writeSync(1, "\\x1b]0;busy\\x07");
            for (let i = 0; !fs.existsSync(process.argv[2]); i++) {
                const once = fs.existsSync(process.argv[2] + ".once"); // one progress update, then silence
                if (once) fs.unlinkSync(process.argv[2] + ".once");
                if (once || (c === "c" && i % 5 === 0)) fs.writeSync(1, "\\x1b[1;30H" + i + "\\x1b[1;1H");
                Atomics.wait(pause, 0, 0, 20);
            }
        }
    }
});
out.on("resize", draw);
draw();
`;

const busy = (...steps) => ["b", ...steps, "free"];
// [name, steps, options]. A step [cols, rows] is a size the viewer reports.
const CASES = [
    ["half the height and back", busy([COLS, 20], [COLS, ROWS])],
    ["a shorter viewer comes and goes", busy("peer", "peer gone")],
    ["normal screen", busy([COLS, 20], [COLS, ROWS]), { screen: "normal" }],
    ["narrower too", busy([50, 20], [COLS, ROWS])],
    ["in steps down and up", busy([COLS, 30], [COLS, 24], [COLS, 12], [COLS, 26], [COLS, ROWS])],
    ["width and height return one after the other", busy([50, ROWS], [50, 20], [50, ROWS], [COLS, ROWS])],
    ["back to a size it drew in between", [[COLS, 30], ...busy([COLS, 12], [COLS, 30])], { rows: 30 }],
    ["higher first", busy([COLS, 50], [COLS, 20], [COLS, ROWS])],
    ["it writes while busy", ["c", [COLS, 20], [COLS, ROWS], "wait", "free"]],
    ["one progress update after the return", busy([COLS, 20], [COLS, ROWS], "once")],
    ["one row too high and back", busy([COLS, 20], [COLS, ROWS], [COLS, 41], [COLS, ROWS])],
    ["a progress update, one row too high and back", busy([COLS, 20], [COLS, ROWS], "once", [COLS, 41], [COLS, ROWS])],
    ["to the height it drew during the first return", [[COLS, 20], [COLS, ROWS], ...busy([COLS, 20], [COLS, 39])], { rows: 39 }],
    ["again before the first return is over",busy([COLS, 20], [COLS, ROWS], [COLS, 15], [COLS, ROWS])],
    ["the viewer leaves before the return is over", busy([COLS, 20], [COLS, ROWS], "leave")],
    ["two rows, one, two", [[COLS, 2], ...busy([COLS, 1], [COLS, 2])], { rows: 2 }],
    // Controls.
    ["another size before the return is over", busy([COLS, 20], [COLS, ROWS], [COLS, 33]), { rows: 33 }],
    ["not busy", [[COLS, 20], [COLS, ROWS]]],
    ["not busy, width only: one redraw per size", [[50, ROWS], [COLS, ROWS]], { frames: 3 }],
    ["not busy, new heights only: one redraw per size", [[COLS, 30], [COLS, 20], [COLS, 25]], { rows: 25, frames: 4 }],
    ["busy for longer than the store waits: the size is right", ["b", [COLS, 20], [COLS, ROWS], "long", "free"], { sizeOnly: true }],
];

export default async function () {
    const sockets = ß.io?.sockets?.sockets;
    if (!sockets || typeof sockets.set !== "function") return ß.selftest.skip("no socket.io on this thread; the store's broadcasts cannot be observed");
    const prefix = "selftest-shrink-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "codepad-shrink-"));
    fs.writeFileSync(path.join(dir, "program.mjs"), PROGRAM);
    const failures = [];
    const rowsOf = (t) => Array.from({ length: t.rows }, (_, y) => t.buffer.active.getLine(t.buffer.active.baseY + y)?.translateToString(true).trimEnd() ?? "");
    const shellFor = (name, gate, screen) => {
        const shell = path.join(dir, name + ".sh");
        fs.writeFileSync(shell, `#!/bin/sh\nexec "${process.execPath}" "${dir}/program.mjs" "${gate}" ${screen}\n`, { mode: 0o755 });
        return shell;
    };
    const open = (o) => { const { error } = store.getOrCreate(o); if (error) throw new Error("the store refused the session: " + error); };
    const until = async (f, what) => { for (let t = 0; t < 500 && !f(); t++) await sleep(10); if (!f()) throw new Error(what()); };

    const run = async ([name, steps, { rows = ROWS, screen = "alt", frames, sizeOnly } = {}], i) => {
        const sessionId = `${prefix}-${i}:term:1`, sid = `${prefix}-${i}`, peer = sid + "-peer", gate = path.join(dir, "gate" + i);
        const shell = shellFor("run" + i, gate, screen), viewer = new Terminal({ cols: COLS, rows: ROWS, allowProposedApi: true, logLevel: "off" });
        const reported = new Set([`${COLS}x${ROWS}`, `${COLS}x20`]), told = [];
        let got = "";
        sockets.set(sid, { data: {}, on() {}, emit(event, p) {
            if (event === "terminal:Terminal:data") { got += p.data; viewer.write(p.data); }
            if (event === "terminal:Terminal:resized") { told.push(`${p.cols}x${p.rows}`); resizeInOrder(viewer, p.cols, p.rows); }
        } });
        // Everything agrees on the size, and every row is the program's own for that size.
        const check = () => {
            const s = store.get(sessionId), want = `${COLS}x${rows}`;
            if (`${s.cols}x${s.rows}` !== want || `${viewer.cols}x${viewer.rows}` !== want) return `session ${s.cols}x${s.rows}, viewer ${viewer.cols}x${viewer.rows}, expected ${want}`;
            if (sizeOnly) return "";
            const now = rowsOf(viewer), bad = now.findIndex((r, y) => !r.startsWith(`${y + 1} of ${want}`));
            return bad < 0 ? "" : `row ${bad + 1} of ${rows} is ${JSON.stringify(now[bad])}`;
        };
        try {
            open({ sessionId, shell, cols: COLS, rows: ROWS, sid });
            await until(() => got.includes(`${ROWS} of ${COLS}x${ROWS}`), () => "the program did not draw");
            for (const s of steps) {
                if (Array.isArray(s)) { reported.add(s.join("x")); store.reportGeometry(sessionId, sid, ...s); await sleep(HOLD); }
                else if (s === "b" || s === "c") { const n = got.length; store.write(sessionId, s, sid); await until(() => got.includes("busy", n), () => "the program is not busy"); }
                else if (s === "free") fs.writeFileSync(gate, "");
                else if (s === "peer") { open({ sessionId, shell, cols: COLS, rows: 20, sid: peer }); await sleep(HOLD); }
                else if (s === "peer gone") {
                    store.disconnect(peer);
                    const now = store.attach(sessionId, sid); // a viewer that attaches right then gets the real size
                    if (now.rows !== ROWS) throw new Error(`attached at ${now.rows} rows right after the return`);
                } else if (s === "leave") store.detach(sessionId, sid);
                else if (s === "wait") await sleep(500);
                else if (s === "once") { const n = got.length; fs.writeFileSync(gate + ".once", ""); await until(() => got.length > n, () => "no progress update"); await sleep(400); }
                else if (s === "long") await sleep((store.NUDGE_MS ?? 0) + 300);
            }
            if (steps.includes("leave")) {
                await sleep(1000); // nobody is attached; then the viewer comes back
                viewer.reset();
                viewer.write(store.attach(sessionId, sid).output);
            }
            // Never judged while the PTY may still be one row short: that state ends on its own after NUDGE_MS.
            await sleep((store.NUDGE_MS ?? 0) + 300);
            await until(() => !check(), check);
            await sleep(500); // and it stays so
            if (check()) throw new Error("later: " + check());
            const copy = new Terminal({ cols: COLS, rows, allowProposedApi: true, logLevel: "off" });
            await new Promise((r) => copy.write(store.attach(sessionId, sid).output, r));
            const same = rowsOf(copy).join("\n") === rowsOf(viewer).join("\n");
            copy.dispose();
            if (!same) throw new Error("the viewer and the server's copy differ");
            store.write(sessionId, "s", sid);
            await until(() => /size \d+x\d+/.test(got), () => "the program did not say its size");
            const says = /size (\d+x\d+)/.exec(got)[1];
            if (says !== `${COLS}x${rows}`) throw new Error(`the PTY is ${says}, expected ${COLS}x${rows}`);
            const odd = told.filter((t) => !reported.has(t));
            if (odd.length) throw new Error("viewers were told sizes nobody reported: " + odd);
            const drawn = got.split("\x1b[2J").length - 1;
            if (frames && drawn !== frames) throw new Error(`${drawn} redraws, expected ${frames}`);
        } catch (e) {
            failures.push(`${name}: ${e.message}`);
        } finally {
            fs.writeFileSync(gate, "");
            store.destroy(sessionId);
            sockets.delete(sid);
            viewer.dispose();
        }
    };

    // Exit and destroy right after a return: what is still pending must not touch a PTY that is gone.
    const gone = async (how) => {
        const sessionId = `${prefix}-${how}:term:1`, sid = `${prefix}-${how}`, shell = shellFor(how, path.join(dir, "none"), "alt");
        let got = "";
        sockets.set(sid, { data: {}, on() {}, emit: (e, p) => { if (e === "terminal:Terminal:data") got += p.data; } });
        try {
            open({ sessionId, shell, cols: COLS, rows: ROWS, sid });
            await until(() => got.includes(`${ROWS} of`), () => "the program did not draw");
            for (const rows of [20, ROWS]) { open({ sessionId, shell, cols: COLS, rows, sid }); await sleep(20); }
            if (how === "exit") store.write(sessionId, "q", sid);
            else store.destroy(sessionId);
            await sleep((store.NUDGE_MS ?? 0) + 200);
            const left = store.get(sessionId);
            if (how === "exit" ? left?.exitCode !== 0 || left.rows !== ROWS : left) throw new Error("unexpected session " + JSON.stringify(left));
        } catch (e) {
            failures.push(`${how} right after the return: ${e.message}`);
        } finally {
            store.destroy(sessionId);
            sockets.delete(sid);
        }
    };

    try {
        await Promise.all([...CASES.map(run), gone("exit"), gone("destroy")]);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
    if (failures.length) throw new Error(`terminal-shrink-return: ${failures.length} of ${CASES.length + 2} cases failed\n  ${failures.join("\n  ")}`);
}
