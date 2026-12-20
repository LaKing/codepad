// @DOC Server-side copy of a terminal session's screen, and the attach snapshot that rebuilds it in a fresh xterm
// Exports: createScreen(cols, rows, onTitle) -> { write, resize, snapshot, dispose }. Used by TerminalSessions; no store API of its own.
//
// A session used to keep the last 100000 chars of raw PTY output and replay them into every re-attaching
// browser. That tail could start inside an escape sequence or a surrogate pair, lost every mode switched
// before the cut (alternate screen, hidden cursor, bracketed paste, application cursor keys) and replayed
// frames drawn at older sizes into the current one. The session now keeps a headless xterm that parses
// every PTY chunk and every negotiated resize in the order the PTY saw them, and an attaching viewer gets
// a SNAPSHOT of that terminal: a byte stream which, written into a fresh xterm of the session's size,
// leaves it in the same state — screen and scrollback, cursor, pen, modes, saved cursor, charsets, and
// whatever escape sequence the output is in the middle of, so the next live chunk continues it.
//
// @xterm/addon-serialize produces the bulk of the stream. What it drops or gets wrong is restored here,
// which needs xterm internals (`_core`). They are all read in this file, the three packages are pinned to
// exact versions in npm.sh, and selftest@servers/terminal-restore.mjs fails if any of them moves.
import headless from "@xterm/headless";
import serialize from "@xterm/addon-serialize";
import unicode11 from "@xterm/addon-unicode11";

const { Terminal } = headless;
const { SerializeAddon } = serialize;
const { Unicode11Addon } = unicode11;

// Scrollback lines kept per session and shipped on attach. The browser keeps 10000 (vue/Terminal.vue);
// the old raw tail held roughly 1000-2500 lines.
const SCROLLBACK_LINES = 1000;

// Both the copy and the snapshot's self-check use the browser's character widths: Unicode 11, see
// vue/Terminal.vue. Different widths would place every emoji differently.
function newTerminal(cols, rows) {
    const term = new Terminal({ cols, rows, scrollback: SCROLLBACK_LINES, allowProposedApi: true, logLevel: "off" });
    term.loadAddon(new Unicode11Addon());
    term.unicode.activeVersion = "11";
    return term;
}

// --- SGR ------------------------------------------------------------------------------------------

// xterm colour modes: 0 default, P16 / P256 palette, RGB.
const CM_P16 = 0x1000000;
const CM_P256 = 0x2000000;
const CM_RGB = 0x3000000;
const CM_MASK = 0x3000000;
const FG_UNDERLINE = 0x10000000;

function sgrColor(mode, value, base) {
    if (mode === CM_P16 || mode === CM_P256) {
        if (value < 8) return String(base + value);
        if (value < 16) return String(base + 60 + value - 8);
        return `${base + 8};5;${value}`;
    }
    return `${base + 8};2;${(value >> 16) & 255};${(value >> 8) & 255};${value & 255}`;
}

// One complete SGR for a cell or the pen, starting from a reset.
function pen(attr) {
    const p = ["0"];
    if (attr.isBold()) p.push("1");
    if (attr.isDim()) p.push("2");
    if (attr.isItalic()) p.push("3");
    // The SGR underline FLAG, not isUnderline(): that one also answers true for an OSC 8 link cell.
    // The extended record is read even when the has-extended flag is clear: xterm keeps an underline
    // colour there with no underline set, and it resurfaces when a link or an underline is set later.
    const ext = attr.extended;
    const style = (ext._ext >>> 26) & 7;
    if (attr.fg & FG_UNDERLINE) {
        const u = attr.hasExtendedAttrs() && style ? style : 1;
        p.push(u === 1 ? "4" : "4:" + u);
    }
    const uc = ext.underlineColor;
    if ((uc & CM_MASK) === CM_RGB) p.push(`58:2::${(uc >> 16) & 255}:${(uc >> 8) & 255}:${uc & 255}`);
    else if (uc & CM_MASK) p.push(`58:5:${uc & 255}`);
    if (attr.isBlink()) p.push("5");
    if (attr.isInverse()) p.push("7");
    if (attr.isInvisible()) p.push("8");
    if (attr.isStrikethrough()) p.push("9");
    if (attr.isOverline()) p.push("53");
    const fm = attr.getFgColorMode();
    const bm = attr.getBgColorMode();
    if (fm) p.push(sgrColor(fm, attr.getFgColor(), 30));
    if (bm) p.push(sgrColor(bm, attr.getBgColor(), 40));
    return `\x1b[${p.join(";")}m`;
}

function openLink(core, urlId) {
    const link = urlId ? core._oscLinkService.getLinkData(urlId) : null;
    if (!link) return "\x1b]8;;\x1b\\";
    return `\x1b]8;${link.id ? "id=" + link.id : ""};${link.uri}\x1b\\`;
}
const CLOSE_LINK = "\x1b]8;;\x1b\\";

// --- modes and charsets -----------------------------------------------------------------------------

// Insert mode is left out: it would turn the repaints below into insertions. It is set last.
function modes(term) {
    const m = term.modes;
    let e = "";
    if (m.applicationCursorKeysMode) e += "\x1b[?1h";
    if (m.applicationKeypadMode) e += "\x1b[?66h";
    if (m.bracketedPasteMode) e += "\x1b[?2004h";
    if (m.originMode) e += "\x1b[?6h";
    if (m.reverseWraparoundMode) e += "\x1b[?45h";
    if (m.sendFocusMode) e += "\x1b[?1004h";
    if (m.wraparoundMode === false) e += "\x1b[?7l";
    e += { x10: "\x1b[?9h", vt200: "\x1b[?1000h", drag: "\x1b[?1002h", any: "\x1b[?1003h" }[m.mouseTrackingMode] || "";
    return e;
}

const MOUSE_ENCODING = { SGR: "\x1b[?1006h", URXVT: "\x1b[?1015h", UTF8: "\x1b[?1005h", SGR_PIXELS: "\x1b[?1016h" };

// xterm keeps a charset as a table object; map each table back to its designator by asking xterm once.
let designators = null;
function designator(charset) {
    if (!designators) {
        designators = new Map();
        const t = new Terminal({ logLevel: "off" });
        for (const d of "0AB4C5RQKYE6ZH7=`<>%2") {
            t._core.writeSync("\x1b(" + d);
            const table = t._core._charsetService._charsets[0];
            if (!designators.has(table)) designators.set(table, d);
        }
        t.dispose();
    }
    const d = designators.get(charset);
    if (d === undefined) throw new Error("TerminalScreen: unknown charset table");
    return d;
}

// G0-G3 and the shift level (SI/SO/LS2/LS3).
function charsets(core) {
    const cs = core._charsetService;
    let e = "";
    ["(", ")", "*", "+"].forEach((g, i) => (e += "\x1b" + g + designator(cs._charsets[i])));
    return e + ["\x0f", "\x0e", "\x1bn", "\x1bo"][cs.glevel];
}

// The DECSC slot of buffer `b`: position, fg/bg pen and charset — all xterm's DECSC keeps. `savedY` is
// an absolute line (kept on its line across scrollback trims, see createScreen).
function savedState(b) {
    const y = Math.max(b.savedY - b.ybase, 0);
    return `\x1b[${y + 1};${(b.savedX || 0) + 1}H` + pen(b.savedCurAttrData) + "\x1b(" + designator(b.savedCharset) + "\x0f";
}

// --- the escape sequence the output is in the middle of ---------------------------------------------

function collected(n) {
    let s = "";
    for (let i = 0; i < 4 && n; i++, n >>= 8) s = String.fromCharCode(n & 255) + s;
    return s;
}

// xterm's Params as text. toArray lists each parameter followed by an array of its subparameters, which
// follow it after colons ("4:" is [4, [-1]]); an empty subparameter is -1 and an empty parameter reads as
// 0, which accumulates the same way when the next chunk continues the digits. A parser that already
// rejects further digits gets one more separator of the kind it is in.
function params(P) {
    let s = "";
    for (const v of P.toArray()) {
        if (Array.isArray(v)) s += ":" + v.map((x) => (x < 0 ? "" : String(x))).join(":");
        else s += (s ? ";" : "") + v;
    }
    if (P._digitIsSub ? P._rejectSubDigits : P._rejectDigits) s += P._digitIsSub ? ":" : ";";
    return s;
}

// Re-open the sequence the copy's parser is inside, from the parser's own state. That state is bounded by
// xterm (32 params with clamped values; OSC/DCS payloads up to its 10 MB limit, past which xterm aborts
// the sequence), so nothing here keeps a buffer of its own. The payload of an open OSC/DCS is the one its
// handler has buffered — reproduced in full, never cut, because the continuous viewer holds it too.
function openSequence(core) {
    const p = core._inputHandler._parser;
    const col = collected(p._collect);
    const prefix = [...col].filter((c) => c >= "<" && c <= "?").join("");
    const inter = [...col].filter((c) => c < "0").join("");
    switch (p.currentState) {
        case 0: return ""; // ground
        case 1: return "\x1b"; // escape
        case 2: return "\x1b" + col; // escape intermediate
        case 3: return "\x1b[" + prefix; // CSI entry
        case 4: return "\x1b[" + prefix + params(p._params); // CSI param
        case 5: return "\x1b[" + prefix + params(p._params) + inter; // CSI intermediate
        case 6: return "\x1b[0<"; // CSI ignore
        case 7: return "\x1b_"; // SOS/PM/APC: ignored alike
        case 8: { // OSC
            const o = p._oscParser;
            if (o._state === 1) return "\x1b]" + (o._id < 0 ? "" : o._id);
            const h = o._active[0];
            if (o._state === 3 || (h && h._hitLimit)) return "\x1b]x"; // aborted: payload ignored
            return "\x1b]" + o._id + ";" + (h ? h._data : "");
        }
        case 9: return "\x1bP" + prefix; // DCS entry
        case 10: return "\x1bP" + prefix + params(p._params);
        case 11: return "\x1bP0<"; // DCS ignore
        case 12: return "\x1bP" + prefix + params(p._params) + inter;
        case 13: { // DCS passthrough
            const d = p._dcsParser;
            const h = d._active[0];
            return "\x1bP" + prefix + params(p._params) + collected(d._ident) + (h && !h._hitLimit ? h._data : "");
        }
    }
    throw new Error("TerminalScreen: unknown parser state " + p.currentState);
}

// --- the serializer's result, checked -----------------------------------------------------------------

// Underline colour as mode + value; xterm can leave stray bits above an 8-bit palette index.
function underlineColor(u) {
    const m = u & CM_MASK;
    if (m === CM_RGB) return m | (u & 0xffffff);
    return m ? m | (u & 0xff) : 0;
}

function cellKey(core, c) {
    const e = c.extended;
    const ext = c.hasExtendedAttrs() ? ((e._ext >>> 26) & 7) + "/" + underlineColor(e.underlineColor) + "/" + (e.urlId ? core._oscLinkService.getLinkData(e.urlId)?.uri : "") : "";
    return [c.getChars(), c.getWidth(), c.fg, c.bg, ext].join("|");
}

// Compare the screen rows of `copy` (the session's buffer) with `check` (the same buffer of a scratch
// terminal fed the snapshot so far) and repaint every cell that differs. addon-serialize drops OSC 8 links,
// underline styles and colours, and mishandles erased cells inside wrapped rows.
function repaint(core, copy, checkCore, check, rows, cols, Cell) {
    let e = "";
    const a = new Cell();
    const b = new Cell();
    for (let y = 0; y < rows; y++) {
        const line = copy.lines.get(copy.ybase + y);
        const other = check.lines.get(check.ybase + y);
        if (!line) continue;
        for (let x = 0; x < cols; x++) {
            line.loadCell(x, a);
            if (a.getWidth() === 0) continue;
            if (other) {
                other.loadCell(x, b);
                if (cellKey(core, a) === cellKey(checkCore, b)) continue;
            }
            const urlId = a.hasExtendedAttrs() ? a.extended.urlId : 0;
            e += `\x1b[${y + 1};${x + 1}H` + pen(a) + (urlId ? openLink(core, urlId) : "") + (a.getChars() || "\x1b[1X") + (urlId ? CLOSE_LINK : "");
        }
    }
    return e;
}

// --- the screen -------------------------------------------------------------------------------------

// `onTitle(title)` is called for every OSC 0/1/2 title in the output, during write(): the copy parses the
// contiguous stream, so a title split across chunks (or ended by an ESC here and the backslash there)
// arrives whole, which a per-chunk match cannot do.
export function createScreen(cols, rows, onTitle) {
    const term = newTerminal(cols, rows);
    if (onTitle) {
        for (const id of [0, 1, 2]) {
            term.parser.registerOscHandler(id, (title) => {
                onTitle(title);
                return false; // xterm's own handling continues
            });
        }
    }
    const serializer = new SerializeAddon();
    term.loadAddon(serializer);
    const core = term._core;
    let highSurrogate = "";

    // DECSC stores an absolute line. The browser's scrollback is ten times longer, so it has not trimmed
    // yet where this copy has: keep the saved cursor on its line. RIS replaces the buffers and announces
    // it through onBufferActivate before it parses anything else, so the new normal buffer is watched
    // from its first line on — also when ESC and c arrive in different chunks.
    let watched = null;
    const watchTrim = () => {
        const normal = core.buffers.normal;
        if (normal.lines === watched) return;
        watched = normal.lines;
        normal.lines.onTrim((n) => (normal.savedY -= n));
    };
    watchTrim();
    core.buffers.onBufferActivate(watchTrim);

    return {
        // Synchronous on purpose: term.write parses later, and a resize or a snapshot taken meanwhile would
        // overtake output the PTY had already produced.
        write(data) {
            core.writeSync(data);
            const last = data.charCodeAt(data.length - 1);
            highSurrogate = last >= 0xd800 && last <= 0xdbff ? data[data.length - 1] : "";
        },

        resize(c, r) {
            term.resize(c, r);
        },

        dispose() {
            term.dispose();
        },

        snapshot() {
            const Cell = Object.getPrototypeOf(core.buffer.getNullCell()).constructor;
            const buffers = core.buffers;
            const check = newTerminal(term.cols, term.rows);
            const checkCore = check._core;
            let out;
            try {
                const normalPart = serializer.serialize({ scrollback: SCROLLBACK_LINES, excludeModes: true, excludeAltBuffer: true });
                checkCore.writeSync(normalPart);
                out = normalPart + repaint(core, buffers.normal, checkCore, checkCore.buffers.normal, term.rows, term.cols, Cell);

                if (term.buffer.active.type === "alternate") {
                    const whole = serializer.serialize({ scrollback: SCROLLBACK_LINES, excludeModes: true });
                    const altPart = whole.slice(normalPart.length);
                    if (!altPart.startsWith("\x1b[?1049h")) throw new Error("TerminalScreen: addon-serialize layout changed");
                    // 1049h performs DECSC itself, so the normal buffer's saved slot is set by putting the
                    // cursor, pen and charset into that state right before it; an ESC 7 would be overwritten.
                    // The serializer then assumes a default pen and charset for the alternate screen.
                    const nb = buffers.normal;
                    const region = nb.scrollTop !== 0 || nb.scrollBottom !== term.rows - 1 ? `\x1b[${nb.scrollTop + 1};${nb.scrollBottom + 1}r` : "";
                    const toAlt = region + savedState(nb) + "\x1b[?1049h\x1b[0m\x1b(B" + altPart.slice("\x1b[?1049h".length);
                    checkCore.writeSync(out.slice(normalPart.length) + toAlt);
                    out += toAlt + repaint(core, buffers.alt, checkCore, checkCore.buffers.alt, term.rows, term.cols, Cell);
                }
            } finally {
                check.dispose();
            }

            const b = core.buffer;
            out += savedState(b) + "\x1b7\x1b(B" + modes(term);

            // DECRC sets the active charset without touching G0-G3; reproduce it the same way. It moves the
            // cursor, so it comes before the final positioning.
            const cs = core._charsetService;
            const viaRestore = cs.charset !== cs._charsets[cs.glevel];
            if (viaRestore) {
                if (cs.charset !== b.savedCharset) throw new Error("TerminalScreen: active charset not reproducible");
                out += charsets(core) + "\x1b8";
            }
            if (b.scrollTop !== 0 || b.scrollBottom !== term.rows - 1) out += `\x1b[${b.scrollTop + 1};${b.scrollBottom + 1}r`;
            const row = core.coreService.decPrivateModes.origin ? b.y - b.scrollTop + 1 : b.y + 1;
            if (b.x >= term.cols) {
                // Pending wrap: only printing into the last column produces it, so reprint that cell last.
                const line = b.lines.get(b.ybase + b.y);
                const cell = new Cell();
                let col = term.cols - 1;
                line.loadCell(col, cell);
                if (cell.getWidth() === 0) line.loadCell(--col, cell);
                const urlId = cell.hasExtendedAttrs() ? cell.extended.urlId : 0;
                let ch = cell.getChars() || " ";
                if (viaRestore && cs.charset && cs.charset[ch] !== undefined) {
                    ch = Object.keys(cs.charset).find((k) => cs.charset[k] === ch);
                    if (ch === undefined) throw new Error("TerminalScreen: pending-wrap glyph not reproducible");
                }
                out += `\x1b[${row};${col + 1}H` + pen(cell) + (urlId ? openLink(core, urlId) : "") + ch + (urlId ? CLOSE_LINK : "");
            } else {
                out += `\x1b[${row};${b.x + 1}H`;
            }
            if (!viaRestore) out += charsets(core);
            if (term.modes.insertMode) out += "\x1b[4h";
            if (core.coreService.isCursorHidden) out += "\x1b[?25l";
            out += MOUSE_ENCODING[core.coreMouseService.activeEncoding] || "";

            const current = core._inputHandler._curAttrData;
            out += pen(current);
            if (current.extended.urlId) out += openLink(core, current.extended.urlId);
            return out + openSequence(core) + highSurrogate;
        },
    };
}
