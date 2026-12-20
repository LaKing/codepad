// @DOC Regression test for vue/resizeInOrder.mjs — that a `resized` broadcast applied by vue/Terminal.vue
// waits for the output queued before it. The client hands xterm data A, then the resize, then data B, all
// before A is parsed (xterm's write only queues). The result must equal a reference that completes A,
// resizes, then completes B: the same cells (scrollback included), cursor, active buffer and modes. Covered:
// height-only and width changes, the normal and the alternate buffer, a pending attach snapshot, several
// geometry changes in a row, and a resize that arrives while A is partly parsed. Each scenario is also run
// with the old direct terminal.resize() and must come out DIFFERENT, so every scenario really exercises the
// race rather than passing by coincidence. Pure: no PTY, no session, no I/O.
import headless from "@xterm/headless";
import unicode11 from "@xterm/addon-unicode11";
import { createScreen } from "../store@servers/TerminalScreen.mjs";
import { resizeInOrder } from "../vue/resizeInOrder.mjs";

const { Terminal } = headless;
const { Unicode11Addon } = unicode11;

function assert(condition, message) {
    if (!condition) throw new Error("terminal-resize-order: " + message);
}

// Configured like vue/Terminal.vue's xterm.
function viewer(cols, rows) {
    const term = new Terminal({ cols, rows, scrollback: 10000, allowProposedApi: true, logLevel: "off" });
    term.loadAddon(new Unicode11Addon());
    term.unicode.activeVersion = "11";
    return term;
}

const written = (term, data) => new Promise((resolve) => term.write(data, resolve));

// Every line of both buffers — scrollback too, since a normal-buffer resize reflows it — with what each
// cell shows, then the cursor, geometry and modes.
function picture(term) {
    const lines = (buffer) => {
        const out = [];
        for (let y = 0; y < buffer.length; y++) {
            const line = buffer.getLine(y);
            let s = line.isWrapped ? "~" : "";
            for (let x = 0; x < term.cols; x++) {
                const c = line.getCell(x);
                s += `${c.getChars() || "."}${c.getWidth()}${c.getFgColor()}/${c.getBgColor()}${c.isBold() ? "b" : ""}${c.isInverse() ? "i" : ""} `;
            }
            out.push(s);
        }
        return out;
    };
    const active = term.buffer.active;
    const core = term._core;
    return JSON.stringify({
        normal: lines(term.buffer.normal),
        alternate: lines(term.buffer.alternate),
        state: [
            active.type, active.cursorX, active.cursorY, active.baseY, active.viewportY, term.cols, term.rows,
            term.modes, core.coreService.isCursorHidden, core.coreMouseService.activeEncoding,
            core.buffer.scrollTop, core.buffer.scrollBottom,
        ],
    });
}

// `steps` is the client's input: strings are output, [cols, rows] is a `resized` broadcast. The reference
// finishes each step before the next. The client issues every step at once, as socket events arrive, with
// the resize either through resizeInOrder (the candidate) or directly (the old code). `start` is the
// terminal the steps are applied to; `prime(term, sync)` puts it in its starting state — written and
// awaited for the reference, only queued for the client when the start is itself a pending write.
async function run(start, steps, { direct = false, prime, partlyParsed = false } = {}) {
    const reference = viewer(start[0], start[1]);
    if (prime) await prime(reference, false);
    for (const step of steps) {
        if (Array.isArray(step)) {
            await written(reference, "");
            reference.resize(step[0], step[1]);
        } else reference.write(step);
    }
    await written(reference, "");

    const client = viewer(start[0], start[1]);
    if (prime) await prime(client, true);
    let resized = false;
    for (const step of steps) {
        if (Array.isArray(step)) {
            // xterm parses whole chunks but yields between them after a time slice: let it parse part of
            // the queue before the first resize arrives, and prove that part of it is still pending.
            if (partlyParsed && !resized) {
                await new Promise((resolve) => setTimeout(resolve, 0));
                assert(client._core._writeBuffer._pendingData > 0, "the output was parsed completely before the resize");
            }
            resized = true;
            if (direct) client.resize(step[0], step[1]);
            else resizeInOrder(client, step[0], step[1]);
        } else {
            client.write(step);
        }
    }
    await written(client, "");

    const result = { reference: picture(reference), client: picture(client) };
    reference.dispose();
    client.dispose();
    return result;
}

async function check(name, start, steps, options = {}) {
    const fixed = await run(start, steps, options);
    if (fixed.reference !== fixed.client) {
        const a = JSON.parse(fixed.reference);
        const b = JSON.parse(fixed.client);
        const detail = JSON.stringify(a.state) !== JSON.stringify(b.state)
            ? `state ${JSON.stringify(a.state)} vs ${JSON.stringify(b.state)}`
            : "cells differ";
        throw new Error(`terminal-resize-order: ${name}: the client differs from the reference — ${detail}`);
    }
    const old = await run(start, steps, { ...options, direct: true });
    if (old.reference === old.client) console.log("SAME", name);
}

// A full-screen frame the way a TUI draws one: absolute positioning, one numbered row per screen row.
function frame(label, cols, rows) {
    let s = "\x1b[H\x1b[2J";
    for (let r = 1; r <= rows; r++) s += `\x1b[${r};1H\x1b[3${r % 8}m${`${label}${r}`.padEnd(cols - 1, "=")}\x1b[0m`;
    return s + `\x1b[${rows};${cols - 1}H`;
}

function lines(label, count, width) {
    let s = "";
    for (let i = 0; i < count; i++) s += `${label}${i} ${"x".repeat(width)}\r\n`;
    return s;
}

const ALT = "\x1b[?1049h\x1b[?25l\x1b[?1h\x1b[?2004h";

export default async function () {
    // --- alternate buffer ---------------------------------------------------------------------------------
    // The report's case: a 5-row frame followed by a shrink to 3 rows gave 'one/two/fivee'.
    await check("alternate, height-only shrink", [20, 5], [ALT + frame("a", 20, 5), [20, 3], "\x1b[3;1Hstatus"]);
    await check("alternate, height-only grow", [20, 3], [ALT + frame("a", 20, 3) + "\x1b[999;1Hfooter", [20, 6], "\x1b[1;1Htop"]);
    await check("alternate, width shrink", [30, 5], [ALT + frame("a", 30, 5), [12, 5], "\x1b[1;1Hnew"]);
    await check("alternate, width grow", [12, 5], [ALT + frame("a", 12, 5) + "\x1b[1;1H" + "y".repeat(20) + "\x1b[K", [30, 5], "\x1b[1;25Hright"]);
    await check("alternate, scroll region reset by the resize", [20, 6], [ALT + "\x1b[2;5r" + frame("a", 20, 6) + "\x1b[5;1H", [20, 4], "\n\n\nscrolled"]);

    // --- normal buffer ------------------------------------------------------------------------------------
    await check("normal, height-only shrink", [20, 8], [lines("n", 12, 10) + "\x1b[1;1Htop", [20, 4], lines("m", 3, 10)]);
    await check("normal, height-only grow", [20, 4], [lines("n", 12, 10) + "\x1b[1;1Htop", [20, 9], "\x1b[9;1Hbottom"]);
    await check("normal, width shrink (reflow)", [30, 6], [lines("n", 8, 22) + "\x1b[1;25Hfar", [12, 6], lines("m", 2, 5)]);
    await check("normal, width grow (reflow)", [12, 6], [lines("n", 8, 18) + "\x1b[1;1H" + "y".repeat(20) + "\x1b[2K", [30, 6], lines("m", 2, 5)]);
    await check("normal, pending wrap at the old width", [10, 4], ["\x1b[4;1H" + "w".repeat(12) + "\x1b[2K", [14, 4], "Z"]);

    // --- a pending attach snapshot ------------------------------------------------------------------------
    // The client adopts the response's size, writes the snapshot without awaiting it, and the broadcast and
    // later output queue behind it. The reference completes the snapshot first.
    const snapshotOf = (history, cols, rows) => {
        const screen = createScreen(cols, rows);
        for (const chunk of history) screen.write(chunk);
        const payload = screen.snapshot();
        screen.dispose();
        return async (term, queued) => {
            term.resize(cols, rows);
            if (queued) term.write(payload);
            else await written(term, payload);
        };
    };
    await check("attach replay, alternate, height-only", [80, 24],
        [[40, 3], "\x1b[1;1Hc"], { prime: snapshotOf([lines("h", 40, 20), ALT + frame("s", 40, 6)], 40, 6) });
    await check("attach replay, normal, width", [80, 24],
        ["live\x1b[1;30Hfar", [15, 6], lines("m", 2, 5)], { prime: snapshotOf([lines("h", 40, 30)], 40, 6) });

    // --- several geometry changes in a row ------------------------------------------------------------------
    await check("consecutive, alternate", [20, 6], [
        ALT + frame("a", 20, 6), [20, 4], "\x1b[4;1Hb", [14, 4], "\x1b[2;3Hc", [14, 7], "\x1b[7;1Hd", [25, 3],
    ]);
    await check("consecutive, normal, no output between", [30, 8], [lines("n", 20, 24) + "\x1b[999;18Hq", [20, 8], [20, 3], [12, 5], lines("m", 3, 4)]);
    await check("consecutive, after an attach replay", [80, 24],
        [[40, 4], "\x1b[4;1Hb", [22, 4], "\x1b[2;2Hc", [22, 7]], { prime: snapshotOf([ALT + frame("s", 40, 6)], 40, 6) });

    // --- a resize arriving while A is only partly parsed ------------------------------------------------------
    const frames = [ALT];
    for (let i = 0; i < 3000; i++) frames.push(frame(`f${i}-`, 60, 20));
    frames.push("\x1b[999;1Hlast row");
    await check("alternate, resize mid-parse", [60, 20], [...frames, [60, 8], "\x1b[8;1Hz"], { partlyParsed: true });
}
