<template>
    <div class="terminal-wrapper" :class="{ 'terminal-exited': exited }">
        <div class="terminal-header" v-if="showHeader">
            <span class="terminal-title">
                <v-icon size="small" class="mr-1">mdi-console</v-icon>
                {{ title || sessionId }}
            </span>
            <span class="terminal-status" v-if="exited">
                <v-chip size="x-small" color="error">Exited ({{ exitCode }})</v-chip>
            </span>
            <v-spacer></v-spacer>
            <v-btn icon size="x-small" variant="text" @click="handleDestroy" title="Close terminal">
                <v-icon>mdi-close</v-icon>
            </v-btn>
        </div>
        <div ref="terminalContainer" class="terminal-container"></div>
    </div>
</template>

<script setup>
import { ref, onMounted, onUnmounted, watch, computed, inject } from "vue";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import "@xterm/xterm/css/xterm.css";
import { resizeInOrder } from "./resizeInOrder.mjs";
import { detachViewer } from "./detachViewer.mjs";
import { resolveTerminalLink } from "./terminalLink.mjs";

import { Socket } from "@/socketio-client/Client.mjs";
const { $socket, socket, connection } = Socket({ module: "#!ß module #!", source: "#!ß source #!" });

const props = defineProps({
    sessionId: { type: String, required: true },
    cwd: { type: String, default: null },
    shell: { type: String, default: null },
    title: { type: String, default: null },
    showHeader: { type: Boolean, default: true },
    // Whether this pane is the one the user is looking at. Inactive panes stay fully laid out
    // (BottomPanel hides them with visibility, not display), so they keep measuring correctly —
    // but they never REPORT, which is what keeps a tab switch or a background splitter drag from
    // pushing a geometry the user cannot see. The measurement is re-reported when the pane
    // becomes active again.
    active: { type: Boolean, default: true },
});

const emit = defineEmits(["exit", "destroy", "attached", "attach-error", "activity", "titleChange"]);

const terminalContainer = ref(null);
const contextMenuState = inject("contextMenuState", null);
const exited = ref(false);
const exitCode = ref(null);

let terminal = null;
let fitAddon = null;
// True while the user has scrolled up from the bottom — gates auto-scroll on new output. It is
// never reset on becoming visible any more: a tab switch must leave the scroll offset alone.
let userScrolledUp = false;
let resizeObserver = null;
let dataHandler = null;
let exitHandler = null;
let resizedHandler = null;
let destroyedHandler = null;
let titleChangedHandler = null;
// True while the attach response's snapshot is being parsed by xterm (see the attach handler).
let replayingBuffer = false;
// The session version the snapshot was taken at. Live chunks up to it are already in the snapshot.
let attachedVersion = -1;
// Versions of the live `data` chunks handed to xterm and not yet parsed, oldest first. xterm parses
// its write queue in order and runs each chunk's callback right after that chunk, so while a chunk is
// being parsed its version is at the head — that is the chunk a query reply answers. `replyIndex`
// counts the replies that chunk has produced so far, so (version, index) names one query.
const parsingVersions = [];
let replyIndex = 0;
// Geometry reporting state. `attached` gates reporting until the session answered (a report the
// server has no viewer record for is discarded anyway); `lastReported` is what THIS viewer last
// told the server it can display, so an unchanged measurement — the tab-switch case — emits
// nothing at all. It is deliberately not the session's geometry: the server may negotiate us down
// to a smaller peer, and that must not make us re-report our own unchanged capacity forever.
let attached = false;
let lastReported = null;
let resizeTimeout = null;

// The geometry bounds, mirrored BY HAND from fun/geometry.mjs — this file runs in the browser and
// cannot import a server module. The lower bounds are @xterm/addon-fit's own clamps (cols >= 2,
// rows >= 1), so every size it can legitimately propose for a visible pane passes. Change one,
// change the other. (Same mirroring contract as vue/tabColors.mjs ↔ fun/tabColors.mjs.)
const MIN_COLS = 2;
const MAX_COLS = 1000;
const MIN_ROWS = 1;
const MAX_ROWS = 1000;

// Terminal theme matching dark IDE style
const terminalTheme = {
    background: "#1e1e1e",
    foreground: "#d4d4d4",
    cursor: "#d4d4d4",
    cursorAccent: "#1e1e1e",
    selection: "#264f78",
    black: "#1e1e1e",
    red: "#f44747",
    green: "#6a9955",
    yellow: "#dcdcaa",
    blue: "#569cd6",
    magenta: "#c586c0",
    cyan: "#4ec9b0",
    white: "#d4d4d4",
    brightBlack: "#808080",
    brightRed: "#f44747",
    brightGreen: "#6a9955",
    brightYellow: "#dcdcaa",
    brightBlue: "#569cd6",
    brightMagenta: "#c586c0",
    brightCyan: "#4ec9b0",
    brightWhite: "#ffffff",
};

// What this pane can display, or null when there is nothing meaningful to report.
//
// Collapse is decided by the CONTAINER's box, never by the proposal: proposeDimensions() clamps a
// zero-height parent up to rows:1, so a fully collapsed splitter and a legitimate one-row pane
// produce the identical proposal. Measuring the box first separates them — a collapsed pane
// reports nothing (the last good geometry stands until it is re-expanded) while a one-row pane
// reports rows:1 and really gets a one-row PTY.
function measure() {
    if (!terminal || !fitAddon || !terminalContainer.value) return null;

    const box = terminalContainer.value.getBoundingClientRect();
    if (box.width < 1 || box.height < 1) return null; // genuinely collapsed / not laid out

    // undefined when xterm has not measured its cell size yet; NaN cols/rows for a display:none
    // parent (parseInt("auto")) — neither is a size, and the integer test below rejects both.
    const proposed = fitAddon.proposeDimensions();
    if (!proposed) return null;

    const { cols, rows } = proposed;
    if (!Number.isInteger(cols) || !Number.isInteger(rows)) return null;
    if (cols < MIN_COLS || cols > MAX_COLS || rows < MIN_ROWS || rows > MAX_ROWS) return null;

    return { cols, rows };
}

// Tell the server what we can display. This is the ONLY place the client emits geometry, and it
// never resizes xterm itself — the size comes back as a `resized` broadcast once the server has
// negotiated it across every viewer.
function reportGeometry() {
    if (!attached || !props.active) return;

    const measured = measure();
    if (!measured) return;
    if (lastReported && lastReported.cols === measured.cols && lastReported.rows === measured.rows) return;

    lastReported = measured;
    $socket.emit("resize", { sessionId: props.sessionId, cols: measured.cols, rows: measured.rows });
}

async function initTerminal() {
    await connection();

    // Create xterm.js instance
    terminal = new Terminal({
        cursorBlink: true,
        fontSize: 14,
        fontFamily: "'Fira Code', 'Cascadia Code', 'Consolas', monospace",
        theme: terminalTheme,
        allowProposedApi: true,
        scrollback: 10000,
        convertEol: false,
        // Mac's forced-selection modifier is Option; bindSelection() fakes it together with Shift.
        macOptionClickForcesSelection: true,
        // Receive file:// OSC-8 links (e.g. from agy/Claude Code) and open /srv/*-project paths in Codepad.
        linkHandler: {
            allowNonHttpProtocols: true,
            activate(_event, uri) {
                const resolved = resolveTerminalLink(uri, window.location.origin);
                if (!resolved) return;
                if (resolved.confirm && !window.confirm(`Open external link?\n\n${resolved.url}`)) return;
                window.open(resolved.url, "_blank", "noopener");
            },
        },
    });

    fitAddon = new FitAddon();
    terminal.loadAddon(fitAddon);
    terminal.loadAddon(new WebLinksAddon());
    // xterm defaults to Unicode 6 widths; the TUIs (Codex's unicode-width, Ink) measure with modern
    // tables, so e.g. U+2705 is wide to them and the cursor drifts. Activated before open() and the
    // attach, so the replay and all live output are parsed with the same widths.
    terminal.loadAddon(new Unicode11Addon());
    terminal.unicode.activeVersion = "11";

    terminal.open(terminalContainer.value);
    bindSelection();

    // One macrotask so the container is laid out and xterm has measured its cell size; only then
    // is there a real measurement to send.
    setTimeout(() => {
        // Geometry is offered ONLY by an active pane. That measurement is what sizes a
        // newly-spawned PTY; omitting it lets an existing session keep the geometry it has (and a
        // brand-new one take the server's documented 80x24 default until this tab is activated).
        const initial = props.active ? measure() : null;
        if (initial) lastReported = initial;

        // Attach to session (creates if doesn't exist)
        $socket.emit(
            "attach",
            {
                sessionId: props.sessionId,
                cwd: props.cwd,
                shell: props.shell,
                ...(initial ? { cols: initial.cols, rows: initial.rows } : {}),
            },
            (response) => {
                if (response.error) {
                    terminal.write(`\r\n\x1b[31mError: ${response.error}\x1b[0m\r\n`);
                    // Tell the parent too: the server has no session, so no broadcast will ever
                    // mention this id and the tab would sit in the strip forever.
                    emit("attach-error", { error: response.error });
                    return;
                }

                attached = true;
                attachedVersion = Number.isInteger(response.version) ? response.version : -1;

                // Adopt the session's geometry BEFORE the snapshot is written: the server serialized
                // its screen at exactly this size, and a grid of another width would re-wrap it. The
                // server is authoritative here — this is our own measured size only when we are the
                // sole viewer.
                if (Number.isInteger(response.cols) && Number.isInteger(response.rows)) {
                    terminal.resize(response.cols, response.rows);
                }

                // The snapshot rebuilds the session's terminal — screen, scrollback, cursor, modes,
                // and any escape sequence the output is in the middle of (store@servers/TerminalScreen.mjs).
                // It carries no complete title sequence; the title is response.title. Live chunks
                // arriving meanwhile queue behind it in xterm's write order.
                if (response.output) {
                    replayingBuffer = true;
                    terminal.write(response.output, () => {
                        replayingBuffer = false;
                    });
                }

                // Check if already exited
                if (response.exitCode !== null && response.exitCode !== undefined) {
                    exited.value = true;
                    exitCode.value = response.exitCode;
                    terminal.write(`\r\n\x1b[33m[Process exited with code ${response.exitCode}]\x1b[0m\r\n`);
                }

                emit("attached", response);

                // The container can have been resized during the attach round-trip; reports were
                // gated until now. Deduplicated against `lastReported`, so normally a no-op.
                reportGeometry();
            }
        );
    }, 50);

    // Track whether user has scrolled up from bottom. Scroll events fired while the pane has no
    // layout (a collapsed splitter, or a parent that is display:none) are not user intent — the
    // browser resets the viewport position — and acting on one would latch userScrolledUp and
    // permanently disable auto-scroll for this terminal. An INACTIVE pane is no longer such a
    // case: BottomPanel hides it with visibility, so it stays laid out and its scroll state is real.
    terminal.onScroll(() => {
        const el = terminalContainer.value;
        if (!el || el.offsetParent === null) return;
        const box = el.getBoundingClientRect();
        if (box.width < 1 || box.height < 1) return;
        const buf = terminal.buffer.active;
        userScrolledUp = buf.viewportY < buf.baseY;
    });

    function scrollToBottom() {
        if (!userScrolledUp) terminal.scrollToBottom();
    }

    // Handle data from server
    dataHandler = ({ sessionId, data, version }) => {
        if (sessionId === props.sessionId && terminal) {
            // The store answers attach synchronously, so a chunk broadcast before our attach
            // response (this socket may still be a viewer from an earlier mount) is already in the
            // snapshot, and socket.io delivers every later one after the response.
            if (!attached || version <= attachedVersion) return;
            parsingVersions.push(version);
            terminal.write(data, () => {
                parsingVersions.shift();
                replyIndex = 0;
            });
            scrollToBottom();
            emit("activity");
        }
    };
    $socket.on("data", dataHandler);

    // Handle exit
    exitHandler = ({ sessionId, exitCode: code, signal }) => {
        if (sessionId === props.sessionId) {
            exited.value = true;
            exitCode.value = code;
            if (terminal) {
                terminal.write(`\r\n\x1b[33m[Process exited with code ${code}${signal ? `, signal ${signal}` : ""}]\x1b[0m\r\n`);
            }
            emit("exit", { exitCode: code, signal });
        }
    };
    $socket.on("exit", exitHandler);

    // The session's negotiated geometry. Applying it is now correct rather than harmful: it is the
    // server's decision across every viewer, not a peer's local measurement, so it cannot start the
    // ping-pong the old code did. It also cannot re-trigger the observer below — that watches the
    // fixed-size .terminal-container, which xterm's own content does not size.
    // The output sent before this broadcast was produced for the old size, and may still be queued
    // (the attach snapshot included), so the resize waits for it in xterm's write order.
    // Before the attach response, the response's own geometry supersedes the broadcast. A queued
    // resize would land between that geometry and the snapshot it belongs to.
    resizedHandler = ({ sessionId, cols, rows }) => {
        if (sessionId === props.sessionId && terminal && attached) {
            resizeInOrder(terminal, cols, rows, scrollToBottom);
        }
    };
    $socket.on("resized", resizedHandler);

    // Handle session destroyed
    destroyedHandler = ({ sessionId }) => {
        if (sessionId === props.sessionId && terminal) {
            terminal.write(`\r\n\x1b[31m[Session destroyed]\x1b[0m\r\n`);
            emit("destroy");
        }
    };
    $socket.on("destroyed", destroyedHandler);

    // Title changes. The server parses the shell's OSC titles out of the whole output stream (its
    // screen copy sees sequences split across chunks), so the client has no title path of its own.
    titleChangedHandler = ({ sessionId, title }) => {
        if (sessionId === props.sessionId) {
            emit("titleChange", title);
        }
    };
    $socket.on("titleChanged", titleChangedHandler);

    // onData carries two kinds of bytes: user input (keys, pastes with their bracketed-paste
    // wrapping, mouse reports) and the answers xterm generates by itself while parsing output
    // (cursor position, device attributes, mode reports). The public API cannot tell them apart;
    // xterm's core fires onUserInput synchronously just before onData for user input only, and
    // @xterm/xterm is pinned in frontend/package.json. Without that hook everything counts as user
    // input — the pre-fix behaviour, never a terminal that cannot be typed into.
    let userInput = false;
    const onUserInput = terminal._core?.coreService?.onUserInput;
    if (onUserInput) onUserInput(() => { userInput = true; });
    else console.warn("Terminal: xterm core has no onUserInput; query replies cannot be told from input");

    // Send input to server
    terminal.onData((data) => {
        const reply = !!onUserInput && !userInput;
        userInput = false;
        if (exited.value) return;
        // A reply produced while the snapshot is written answers a query from the session's
        // past; the program that asked is long gone, so the answer would land as typed junk.
        if (reply && replayingBuffer) return;
        const message = { sessionId: props.sessionId, data };
        if (reply) {
            message.reply = true;
            // A live reply is tagged with the query it answers: every viewer parses the same query,
            // and the server takes the first answer to each query, whichever viewer sends it. A focus report comes
            // from a focus change, not from parsing a chunk, so it names no query.
            if (data !== "\x1b[I" && data !== "\x1b[O") {
                message.version = parsingVersions[0];
                message.index = replyIndex++;
            }
        }
        $socket.emit("write", message);
    });

    // The container changed size — re-measure and report, debounced so a splitter drag sends one
    // report at the end instead of one per frame. The client does NOT fit itself here; the server
    // answers with `resized` and that is what sizes xterm.
    resizeObserver = new ResizeObserver(() => {
        if (resizeTimeout) clearTimeout(resizeTimeout);
        resizeTimeout = setTimeout(reportGeometry, 50);
    });
    resizeObserver.observe(terminalContainer.value);
}

// Selection and copy must work without modifier keys, whatever the program in the terminal does.
//
// A TUI that turns on mouse tracking (Codex, Claude Code) makes xterm send every click and drag to
// the program and disables its own selection; only a click with the "force selection" modifier
// (Shift, Option on Mac) still selects. A plain left press is turned into exactly that press here,
// in the capture phase before xterm's listeners see it — so left drag always selects, while the
// wheel and the other buttons keep reaching the program.
//
// The right click must not use the app-wide menu: it reads window.getSelection(), which never sees
// xterm's selection, so it offered no Copy. The terminal answers the contextmenu itself.
function bindSelection() {
    const el = terminalContainer.value;
    const isMac = /Mac/.test(navigator.platform);

    el.addEventListener(
        "mousedown",
        (ev) => {
            if (terminal.modes.mouseTrackingMode === "none") return;
            if (ev.button === 2) {
                // Right press opens our menu; it is not a click for the program.
                ev.stopPropagation();
                return;
            }
            if (ev.button !== 0) return;
            // A forced press with a selection present would EXTEND it; a plain press starts anew.
            if (!ev.shiftKey) terminal.clearSelection();
            Object.defineProperty(ev, "shiftKey", { value: true });
            if (isMac) Object.defineProperty(ev, "altKey", { value: true });
        },
        true,
    );

    el.addEventListener("contextmenu", (ev) => {
        if (!contextMenuState) return;
        ev.preventDefault();
        ev.stopPropagation();

        const items = [];
        const selected = terminal.getSelection();
        if (selected) {
            const label = selected.length > 30 ? selected.substring(0, 30) + "..." : selected;
            items.push({
                icon: "mdi-content-copy",
                label: `¤¤&en Copy: ¤¤&hu Másolás: ¤¤ "${label}"`,
                onClick: async () => {
                    await copyToClipboard(selected);
                    terminal.focus();
                },
            });
        }
        if (!exited.value) {
            items.push({
                icon: "mdi-content-paste",
                label: "¤¤&en Paste ¤¤&hu Beillesztés ¤¤",
                onClick: async () => {
                    try {
                        const text = await navigator.clipboard.readText();
                        if (text) terminal.paste(text);
                    } catch (err) {
                        console.error("Terminal: paste failed:", err);
                    }
                    terminal.focus();
                },
            });
        }
        items.push({
            icon: "mdi-select-all",
            label: "¤¤&en Select all ¤¤&hu Összes kijelölése ¤¤",
            onClick: () => terminal.selectAll(),
        });

        contextMenuState.x = ev.clientX;
        contextMenuState.y = ev.clientY;
        contextMenuState.items = items;
        contextMenuState.show = true;
    });

    // Ctrl+Shift+C copies the selection (Ctrl+C stays SIGINT). Returning false keeps it from the PTY.
    terminal.attachCustomKeyEventHandler((ev) => {
        if (ev.type === "keydown" && ev.ctrlKey && ev.shiftKey && ev.code === "KeyC" && terminal.hasSelection()) {
            ev.preventDefault();
            copyToClipboard(terminal.getSelection());
            return false;
        }
        return true;
    });
}

async function copyToClipboard(text) {
    try {
        if (navigator.clipboard && window.isSecureContext) {
            await navigator.clipboard.writeText(text);
        } else {
            const textArea = document.createElement("textarea");
            textArea.value = text;
            textArea.style.position = "fixed";
            textArea.style.left = "-999999px";
            document.body.appendChild(textArea);
            textArea.focus();
            textArea.select();
            document.execCommand("copy");
            textArea.remove();
        }
    } catch (err) {
        console.error("Terminal: copy failed:", err);
    }
}

function handleDestroy() {
    $socket.emit("destroy", { sessionId: props.sessionId }, () => {
        emit("destroy");
    });
}

// Focus terminal
function focus() {
    if (terminal) {
        terminal.focus();
    }
}

// Becoming visible is not a re-sync any more: an inactive pane keeps its layout, so nothing about
// it desynced while it was hidden and a tab switch must change nothing the user can see. The one
// thing that CAN have happened is a splitter drag while this tab was in the background, whose
// report was suppressed — send it now.
watch(
    () => props.active,
    (isActive) => {
        if (isActive) reportGeometry();
    },
);

// Expose methods to parent
defineExpose({ focus });

onMounted(() => {
    initTerminal();
});

onUnmounted(() => {
    // Clean up event listeners
    if (dataHandler) $socket.off("data", dataHandler);
    if (exitHandler) $socket.off("exit", exitHandler);
    if (resizedHandler) $socket.off("resized", resizedHandler);
    if (destroyedHandler) $socket.off("destroyed", destroyedHandler);
    if (titleChangedHandler) $socket.off("titleChanged", titleChangedHandler);

    // Detach from session (keeps it running) — not after a disconnect: a deferred detach would go out
    // under the reconnected sid and remove the replacement pane's viewer (vue/detachViewer.mjs).
    detachViewer($socket, socket, props.sessionId);

    // Clean up resize observer, and the debounce it may have left pending — a report firing after
    // unmount would emit for a session this component has just detached from.
    if (resizeObserver) {
        resizeObserver.disconnect();
    }
    if (resizeTimeout) {
        clearTimeout(resizeTimeout);
        resizeTimeout = null;
    }

    // Dispose terminal
    if (terminal) {
        terminal.dispose();
    }
});
</script>

<style scoped>
.terminal-wrapper {
    display: flex;
    flex-direction: column;
    height: 100%;
    width: 100%;
    background: #1e1e1e;
    border-radius: 4px;
    overflow: hidden;
}

.terminal-header {
    display: flex;
    align-items: center;
    padding: 4px 8px;
    background: #252526;
    border-bottom: 1px solid #3c3c3c;
    min-height: 32px;
}

.terminal-title {
    font-size: 12px;
    color: #cccccc;
    display: flex;
    align-items: center;
}

.terminal-status {
    margin-left: 8px;
}

.terminal-container {
    flex: 1;
    overflow: hidden;
}

.terminal-exited .terminal-container {
    opacity: 0.7;
}

/* xterm.js overrides */
:deep(.xterm) {
    height: 100%;
    padding: 4px;
}
</style>
