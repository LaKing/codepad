// @DOC Regression test for store@servers/TerminalScreen.mjs — that an attach snapshot, written into a fresh
// xterm, rebuilds the session's terminal: after more output than the old 100000-char raw tail held, the
// payload starts on a clean boundary with no lone surrogate, the modes survive, and the fresh viewer then
// matches a viewer that was attached all along — in visible cells, attributes, cursor, active buffer and
// modes — also while further output arrives, also when the snapshot is taken inside an unfinished escape
// sequence of any length, and when later output restores a saved cursor. Pure: no PTY, no session, no I/O.
//
// The reference "continuously attached viewer" is a headless xterm configured like vue/Terminal.vue's
// (10000 lines of scrollback, Unicode 11 widths) that parses every chunk. The restored viewer is a fresh
// one that gets the snapshot and then every later chunk and resize, as the client does. Comparisons cover
// what a cell shows: attributes that cannot be seen on a blank cell (foreground, bold, italic, dim on a
// space; anything but the background on an empty cell) are left out — addon-serialize does not keep them,
// and no reader can tell.
//
// Not covered, by design: a resize AFTER attach while the alternate screen holds a line that xterm keeps
// hidden above its viewport (from an earlier shrink with the cursor on the bottom row). A later grow brings
// that line back in the continuous viewer; no byte stream can create it in a fresh one. See module.md.
import headless from "@xterm/headless";
import unicode11 from "@xterm/addon-unicode11";
import { createScreen } from "../store@servers/TerminalScreen.mjs";

const { Terminal } = headless;
const { Unicode11Addon } = unicode11;

function assert(condition, message) {
    if (!condition) throw new Error("terminal-restore: " + message);
}

function viewer(cols, rows) {
    const term = new Terminal({ cols, rows, scrollback: 10000, allowProposedApi: true, logLevel: "off" });
    term.loadAddon(new Unicode11Addon());
    term.unicode.activeVersion = "11";
    return term;
}

const written = (term, data) => new Promise((resolve) => term.write(data, resolve));

function underlineColor(u) {
    const m = u & 0x3000000;
    if (m === 0x3000000) return m | (u & 0xffffff);
    return m ? m | (u & 0xff) : 0;
}

function cells(term) {
    const buffer = term.buffer.active;
    const out = [];
    for (let y = 0; y < term.rows; y++) {
        const line = buffer.getLine(buffer.viewportY + y);
        for (let x = 0; x < term.cols; x++) {
            const c = line.getCell(x);
            const ch = c.getChars();
            if (ch === "") {
                out.push(["", c.getWidth(), c.getBgColor(), c.getBgColorMode()].join("|"));
                continue;
            }
            const blank = ch === " ";
            const e = c.hasExtendedAttrs() ? c.extended : null;
            out.push([
                ch, c.getWidth(),
                blank ? "" : c.getFgColor(), blank ? "" : c.getFgColorMode(), c.getBgColor(), c.getBgColorMode(),
                blank ? "" : c.isBold(), blank ? "" : c.isItalic(), blank ? "" : c.isDim(),
                c.isUnderline(), c.isInverse(), c.isStrikethrough(), c.isOverline(),
                e ? (e._ext >>> 26) & 7 : 0, e ? underlineColor(e.underlineColor) : 0,
                e && e.urlId ? term._core._oscLinkService.getLinkData(e.urlId)?.uri : "",
            ].join("|"));
        }
    }
    return out;
}

function state(term) {
    const b = term._core.buffer;
    return JSON.stringify([
        term.buffer.active.type, term.buffer.active.cursorX, term.buffer.active.cursorY, term.cols, term.rows,
        term.modes, term._core.coreService.isCursorHidden, term._core.coreMouseService.activeEncoding, b.scrollTop, b.scrollBottom,
    ]);
}

function same(reference, restored, what) {
    const a = cells(reference);
    const b = cells(restored);
    const differing = a.findIndex((cell, i) => cell !== b[i]);
    assert(differing < 0, `${what}: cell ${differing} differs — expected ${a[differing]}, got ${b[differing]}`);
    assert(state(reference) === state(restored), `${what}: state differs — expected ${state(reference)}, got ${state(restored)}`);
}

// More than the old raw tail held: mixed SGR (truecolor), CUP-free text, OSC titles and links, emoji.
function history() {
    let s = "";
    for (let i = 0; s.length < 120000; i++) {
        s += `\x1b[38;2;9;${i % 255};9m${i} 😀✅ é\x1b[1mb\x1b[0m\x1b]0;title ${i}\x07\x1b]8;;http://h/${i}\x1b\\l\x1b]8;;\x1b\\\r\n`;
    }
    return s;
}

// Feed `before` to both, snapshot, then `after` to both; the restored viewer is written without awaiting,
// so the live chunks queue behind the snapshot exactly as they do in the browser.
async function restore(before, after = [], { cols = 80, rows = 24 } = {}) {
    const reference = viewer(cols, rows);
    const screen = createScreen(cols, rows);
    try {
        for (const chunk of before) {
            if (Array.isArray(chunk)) {
                reference.resize(chunk[0], chunk[1]);
                screen.resize(chunk[0], chunk[1]);
                continue;
            }
            await written(reference, chunk);
            screen.write(chunk);
        }
        const payload = screen.snapshot();
        const restored = viewer(reference.cols, reference.rows);
        restored.write(payload);
        for (const chunk of after) {
            restored.write(chunk);
            await written(reference, chunk);
        }
        await written(restored, "");
        return { reference, restored, payload };
    } finally {
        screen.dispose();
    }
}

async function check(name, before, after) {
    const { reference, restored, payload } = await restore(before, after);
    same(reference, restored, name);
    reference.dispose();
    restored.dispose();
    return payload;
}

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

export default async function () {
    const H = history();

    // --- AC1: a clean start, no lone surrogate, no fragment printed as text --------------------------------
    {
        // Chunks cut at every awkward place: inside CSI parameters, inside an OSC, between the halves of
        // a surrogate pair — the places the old slice(-100000) could start at.
        const chunks = [];
        for (let i = 0; i < H.length; i += 997) chunks.push(H.slice(i, i + 997));
        const { reference, restored, payload } = await restore(chunks, ["\r\nafter"]);
        assert(!LONE_SURROGATE.test(payload), "the payload contains a lone surrogate");
        assert(payload.charCodeAt(0) === 0x1b || payload.charCodeAt(0) >= 0x20, "the payload starts with a control character");
        assert(!/^[\d;:]+m/.test(payload), "the payload starts with an SGR fragment");
        same(reference, restored, "AC1 mixed output past the retention limit");
    }

    // --- AC2: the modes survive the retention limit --------------------------------------------------------
    {
        const { restored } = await restore(["\x1b[?1049h\x1b[?25l\x1b[?2004h\x1b[?1h", H]);
        assert(restored.buffer.active.type === "alternate", "AC2: the alternate buffer is not active");
        assert(restored._core.coreService.isCursorHidden === true, "AC2: the cursor is not hidden");
        assert(restored.modes.bracketedPasteMode === true, "AC2: bracketed paste is off");
        assert(restored.modes.applicationCursorKeysMode === true, "AC2: application cursor keys are off");
    }

    // --- AC3: output arrives during restoration, inside an unfinished sequence of any length ---------------
    // The snapshot is taken with the sequence open; the rest of it is the first live chunk. xterm bounds
    // what it keeps (32 CSI params, 10 MB of OSC/DCS payload, past which it aborts the sequence).
    const oscPayload = "T".repeat(200000);
    const osc = await check("open 200k OSC 0", [H, "\x1b[31m\x1b]0;" + oscPayload], ["T\x07after\r\n"]);
    // The open payload is reproduced in full, never cut: a shorter one would change what the sequence does.
    assert(osc.endsWith("\x1b]0;" + oscPayload), "the open OSC payload is not reproduced in full");
    await check("open 100k OSC 8 link", [H, "\x1b]8;;http://" + "u".repeat(100000)], ["uuu\x1b\\LINK\x1b]8;;\x1b\\ plain"]);
    await check("open 100k DCS", [H, "\x1bP0;1|" + "d".repeat(100000)], ["ddd\x1b\\X"]);
    await check("open 100k APC", [H, "\x1b_" + "a".repeat(100000)], ["a\x1b\\Y"]);
    await check("open CSI with 50000 params", [H, "\x1b[" + "1;".repeat(50000)], ["4mZ\x1b[0m"]);
    await check("open CSI with 100000 zero digits", [H, "\x1b[38;5;" + "0".repeat(100000)], ["9mQ"]);
    await check("OSC past xterm's 10 MB limit", [H, "\x1b]0;" + "x".repeat(10_000_050)], ["y\x07Z"]);
    await check("split surrogate pair", [H, "a\uD83D"], ["\uDE00b"]);
    // Subparameters follow their parameter after a colon: an open "4:" must not come back as "4;".
    await check("open colon subparameter", [H, "\x1b[4:"], ["3mXYZ"]);
    await check("open colon subparameters, empty one", [H, "\x1b[38:2::1:"], ["2:3mQ\x1b[4:2mR"]);
    // An OSC ends at the ESC of its ESC-backslash terminator; the backslash arrives live.
    await check("OSC ended by an ESC at the chunk end", [H, "\x1b]0;HELLO\x1b"], ["\\after"]);

    // --- AC3: saved cursor and charsets ---------------------------------------------------------------------
    await check("DECSC / DECRC", [H, "\x1b[5;10H\x1b[1;32m\x1b7\x1b[0m\x1b[20;1Hmoved"], ["\x1b8SAVED"]);
    await check("CSI s / CSI u", [H, "\x1b[7;3H\x1b[s\x1b[22;1Hmoved"], ["\x1b[uCSIU"]);
    await check("normal saved cursor across the alternate screen", [H, "\x1b[4;4H\x1b[35m\x1b[?1049h\x1b[0malt\x1b[10;10H\x1b7\x1b[1;1H"], ["\x1b8A\x1b[?1049lN"]);
    await check("saved cursor after scrolling", [H, "\x1b[12;7H\x1b7\x1b[24;1H" + "x\r\n".repeat(5)], ["\x1b8S"]);
    await check("RIS, save, scroll", [H, "\x1bc" + "r\r\n".repeat(1200) + "\x1b[12;7H\x1b7\x1b[24;1H" + "x\r\n".repeat(5)], ["\x1b8S"]);
    await check("RIS split across chunks, save, scroll", [H, "\x1b", "c" + "r\r\n".repeat(1200) + "\x1b[12;7H\x1b7\x1b[24;1H" + "x\r\n".repeat(5)], ["\x1b8S"]);
    await check("G0 line drawing", [H, "\x1b(0"], ["lqqk"]);
    await check("SO to G1", [H, "\x1b)0\x0e"], ["lqqk\x0fabc"]);
    await check("DECRC restores another charset", [H, "\x1b(0\x1b7\x1b(B\x1b8"], ["qqq"]);

    // --- AC3: cursor, pen and screen details ----------------------------------------------------------------
    await check("pending wrap", [H, "\x1b[24;1H" + "w".repeat(80)], ["Z"]);
    await check("pending wrap after a wide char", [H, "\x1b[24;1H" + "w".repeat(78) + "😀"], ["Z"]);
    await check("insert mode", [H, "\x1b[4h\x1b[3;1Habcdef\x1b[3;2H"], ["XY"]);
    await check("scroll region", [H, "\x1b[3;20r\x1b[20;1H"], ["a\r\nb\r\nc\r\n"]);
    await check("links and styled underlines", [H, "\x1b]8;;http://a/1\x1b\\one\x1b]8;;\x1b\\ \x1b[4:3;58;2;9;8;7mcurly\x1b[0m 😀\x1b]8;id=k;http://b\x1b\\✅w\x1b]8;;\x1b\\"], ["\r\nnext"]);
    await check("pen carried into live output", [H, "\x1b[1;4:2;38;5;200;48;2;1;2;3m"], ["styled"]);

    // --- the shared title: parsed from the contiguous stream, not per chunk ------------------------------
    // TerminalSessions takes session.title from onTitle; with no viewer attached nothing else sees it.
    {
        const titles = [];
        const screen = createScreen(80, 24, (title) => titles.push(title));
        try {
            screen.write(H);
            screen.write("\x1b]0;NEW TI");
            screen.write("TLE\x07");
            assert(titles[titles.length - 1] === "NEW TITLE", `a title split across chunks gave ${JSON.stringify(titles.at(-1))}`);
            screen.write("\x1b]2;HELLO\x1b");
            screen.write("\\");
            assert(titles[titles.length - 1] === "HELLO", `a title ended by a split ESC-backslash gave ${JSON.stringify(titles.at(-1))}`);
            screen.write("\x1b]1;icon\x07");
            assert(titles[titles.length - 1] === "icon", "an OSC 1 title was not reported");
        } finally {
            screen.dispose();
        }
    }

    // --- AC3: randomized — historical resizes, a random attach point, chunks of any size -----------------
    let seed = 7;
    const rnd = (n) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), seed % n);
    const tokens = [
        () => `\x1b[38;2;200;${rnd(255)};50mrow ${rnd(999)} 😀✅ é`, () => "\x1b[1mB\x1b[22m", () => "\x1b[0m", () => "\r\n", () => "\r\n",
        () => `\x1b]0;t${rnd(99)}\x07`, () => "\x1b]8;;http://x\x1b\\l\x1b]8;;\x1b\\", () => "\x1b7", () => "\x1b8", () => "\x1b[s", () => "\x1b[u",
        () => `\x1b[${1 + rnd(30)};${1 + rnd(90)}H`, () => "\x1b(0lqqk\x1b(B", () => "\x1b(0", () => "\x1b(B", () => "\x1b)0\x0e", () => "\x0f",
        () => "\x1b[?1049h", () => "\x1b[?1049l", () => "\x1b[?25l", () => "\x1b[?25h", () => "\x1b[?2004h", () => "\x1b[?1h",
        () => "\x1b[?1006h\x1b[?1002h", () => `\x1b[${1 + rnd(5)};${15 + rnd(8)}r`, () => "\x1b[r", () => "\x1b[4:3mU\x1b[24m", () => "\x1b[7mI\x1b[27m",
        () => "\x1b]0;" + "L".repeat(20000 + rnd(30000)) + "\x07", () => "\x1bP1$qm\x1b\\", () => "\x1bP0;1|" + "d".repeat(5000) + "\x1b\\",
        () => "\x1b_" + "a".repeat(9000) + "\x1b\\", () => "\x1b[" + "1;".repeat(3000) + "4m", () => "\x1b[" + "0".repeat(9000) + "1m",
        () => "\x1b]8;;http://" + "u".repeat(30000) + "\x1b\\link\x1b]8;;\x1b\\", () => "\x1bD\x1bM", () => "\x1bc",
        () => `\x1b[4:${1 + rnd(5)};58;2;${rnd(255)};3;4mUL\x1b[59;24m`, () => `\x1b]8;;http://p/${rnd(9)}\x1b\\file${rnd(9)}.js\x1b]8;;\x1b\\`,
        () => "\x1b[58;5;3;4mU\x1b[0m",
    ];
    for (let trial = 0; trial < 8; trial++) {
        let stream = "";
        while (stream.length < 250000) stream += tokens[rnd(tokens.length)]();
        const chunks = [];
        for (let pos = 0; pos < stream.length;) {
            const n = 1 + rnd(rnd(4) ? 300 : 40000);
            chunks.push(stream.slice(pos, pos + n));
            pos += n;
        }
        const attachAt = 110000 + rnd(100000);
        const before = [];
        const after = [];
        let seen = 0;
        for (const chunk of chunks) {
            (seen < attachAt ? before : after).push(chunk);
            seen += chunk.length;
            if (seen < attachAt && rnd(30) === 0) before.push([40 + rnd(80), 10 + rnd(20)]);
        }
        // Right after the first live chunk (output during restoration), and after everything.
        const first = await restore(before, after.slice(0, 1));
        same(first.reference, first.restored, `trial ${trial}, first live chunk`);
        const all = await restore(before, after);
        same(all.reference, all.restored, `trial ${trial}, end`);
    }
}
