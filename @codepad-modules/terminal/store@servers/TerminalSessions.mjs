// @DOC Store managing persistent terminal sessions - tracks PTY processes with connected socket viewers
// Exports: create, attach, detach, write, reportGeometry, withdrawGeometry, destroy, disconnect, list, get, getOrCreate, setTitle, setLabel, setColor, reorder, RESIZE_SETTLE_MS, NUDGE_MS

import pty from "node-pty";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
// Imported as a FILE, not through this.fun: the fun loader's wrapper is fail-soft (it catches and
// returns undefined), and a validator that can silently answer `undefined` is a validator that can
// silently pass. The loader still registers the same file as this.fun.geometry for other callers.
import validGeometry, { negotiate } from "../fun/geometry.mjs";
import { createScreen } from "./TerminalScreen.mjs";

// Map: sessionId -> { pty, screen, outputBuffer, viewers: Map<sid, timestamp>, viewerGeometry: Map<sid, {cols, rows}>,
//                     settling, wrote, left, nudge, lastReply, version, cwd, shell, exitCode, cols, rows, title, label, color, order }
const Sessions = new Map();

// The raw tail kept for the mirror log only. A re-attaching viewer gets the screen snapshot instead
// (TerminalScreen.mjs): a raw tail cut at an arbitrary point cannot rebuild a terminal's state.
const MAX_BUFFER_SIZE = 100000;
const DEFAULT_SHELL = os.platform() === "win32" ? "powershell.exe" : "bash";

// The documented default geometry, used ONLY when a spawn supplies no geometry at all (a pane that
// attached before it could measure itself). It is never a fallback for an invalid value — that is
// refused, see ingestGeometry.
const DEFAULT_COLS = 80;
const DEFAULT_ROWS = 24;

// A manual tab label is collaborative, client-supplied text rendered in every viewer's tab strip:
// strip control characters (they would break the strip layout) and cap the length.
const MAX_LABEL_LENGTH = 64;

// PTY lifecycle bounds (audit 2026-07-02 #011): cap concurrent sessions so a client cannot loop
// `attach` with fresh ids to exhaust host processes/memory, and reap naturally-exited sessions
// after a short retention window so dead entries + mirror files do not accumulate forever.
const MAX_SESSIONS_TOTAL = 200;
const MAX_SESSIONS_PER_WORKSPACE = 20;
const EXIT_RETENTION_MS = 60000;

// The MCP endpoint handed to terminal children as $CODEPAD_MCP. Derived from the LIVE mcp thread
// configuration, never hardcoded: the scheme follows `roles.servers.tls` (which is false — the
// endpoint speaks plain HTTP, so the old "https://localhost:7901/mcp" could not connect at all), and
// the port differs between development (7900) and production (7901). Always loopback: this is an
// in-box address for a child process, not a routable one.
function mcpEndpoint() {
    const servers = ß.thread?.("mcp")?.roles?.servers;
    if (!servers?.port) return null; // no mcp thread on this box — leave the variable unset
    const protocol = servers.tls === false ? "http" : "https";
    return `${protocol}://localhost:${servers.port}/mcp`;
}

// Sanitize sessionId for use as a filename (e.g. "workspace:term:1" -> "workspace_term_1")
function mirrorFilePath(sessionId) {
    const sanitized = sessionId.replace(/[^a-zA-Z0-9_.-]/g, "_");
    return path.join(ß.TERMINAL_DIR, sanitized + ".log");
}

// Debounced mirror writes — schedule an async write, coalescing rapid updates
const mirrorTimers = new Map();
const MIRROR_DEBOUNCE_MS = 200;

function mirrorOutput(sessionId, outputBuffer) {
    // If there's already a pending write, it will pick up the latest buffer
    if (mirrorTimers.has(sessionId)) return;

    mirrorTimers.set(sessionId, setTimeout(() => {
        mirrorTimers.delete(sessionId);
        const session = Sessions.get(sessionId);
        if (!session) return;
        const fp = mirrorFilePath(sessionId);
        fs.writeFile(fp, session.outputBuffer, (err) => {
            if (err) ß.debug("Terminal mirror write failed for " + sessionId + ": " + err.message);
        });
    }, MIRROR_DEBOUNCE_MS));
}

// Synchronous mirror for initial file creation and final flush
function mirrorOutputSync(sessionId, outputBuffer) {
    try {
        fs.writeFileSync(mirrorFilePath(sessionId), outputBuffer);
    } catch (e) {
        ß.debug("Terminal mirror write failed for " + sessionId + ": " + e.message);
    }
}

// Remove the mirror file for a destroyed session
function mirrorRemove(sessionId) {
    try {
        const fp = mirrorFilePath(sessionId);
        if (fs.existsSync(fp)) fs.unlinkSync(fp);
    } catch (e) {
        ß.debug("Terminal mirror remove failed for " + sessionId + ": " + e.message);
    }
}

function sanitizeLabel(label) {
    if (typeof label !== "string") return null;
    // eslint-disable-next-line no-control-regex
    const clean = label.replace(/[\x00-\x1f\x7f]/g, " ").trim().slice(0, MAX_LABEL_LENGTH);
    return clean || null;
}

// --- The single geometry ingress -----------------------------------------------------------
// Every path that accepts CLIENT-supplied cols/rows — spawn, attach and a viewer's resize report
// — crosses this one function, and it REFUSES what it cannot validate instead of normalizing it.
// Normalizing was the old shape (`create` substituted 80x24 for anything odd) and it made "the
// client cannot push a bad geometry to the PTY" unfalsifiable: a bad geometry silently became a
// good one, so nothing downstream could tell the two apart.
//
//   both absent  -> { absent: true }   caller decides: default on spawn, keep on attach
//   valid        -> { cols, rows }
//   anything else-> { error }          including "one supplied, one missing"
function ingestGeometry(cols, rows) {
    const colsAbsent = cols === undefined || cols === null;
    const rowsAbsent = rows === undefined || rows === null;
    if (colsAbsent && rowsAbsent) return { absent: true };
    if (!validGeometry(cols, rows)) return { error: "Invalid terminal geometry" };
    return { cols, rows };
}

// How long a viewer's geometry report waits for the next one before the session is re-negotiated.
// Every pty.resize is a SIGWINCH the app answers with a redraw AND a reflow of every viewer's normal
// buffer; an app that erases its previous frame by counting lines (Ink's log-update) misses the rows
// a shrink's reflow added, so each intermediate size of one splitter drag can leave stale rows behind.
// The client debounces its observer by 50 ms, but a drag that pauses longer still sends a report per
// pause; reports within this window are coalesced into one resize to the size in force at its end.
export const RESIZE_SETTLE_MS = 150;

// Re-derive the session's shared geometry from every viewer that has reported one, and push it to
// the PTY when it actually changed. The result is the per-dimension minimum (fun/geometry.mjs), so
// it depends on the SET of viewers and not on who resized last — the deterministic multi-viewer
// rule. The broadcast goes to EVERY viewer including the one that just reported, because the
// negotiated size can differ from what that viewer measured; the server is authoritative and each
// client applies what it is told rather than sizing itself.
function applyNegotiated(sessionId, session) {
    // An immediate negotiation (attach, detach, disconnect) reads every report already in the map, so
    // it also settles a pending coalesced one: its waiters are answered here and its timer has no work.
    const settling = session.settling;
    if (settling) {
        clearTimeout(settling.timer);
        session.settling = null;
    }
    negotiateNow(sessionId, session);
    settling?.resolve({ success: true, cols: session.cols, rows: session.rows });
}

// A program that was busy while the height shrank and came back wakes up to the size it already knew, draws
// nothing, and the rows the shrink cut off stay blank. So on such a return the PTY gets one row less for NUDGE_MS
// and then the real height: whenever the program wakes up in that time, it sees a real change, and then another.
// Output does not end the wait: a busy program can write without having looked at its size.
// Only the PTY is ever short; the session, the screen copy and every viewer are at the real size throughout.
export const NUDGE_MS = 2000;
const MAX_SIZES = 100;

// `session.left`: the sizes the program wrote at, so may know -> the lowest height since. An entry starts over
// only when a nudge at that size has run its full time (restoreHeight), not when another size cuts it short.
function remember(session, size, low) {
    session.left.delete(size); // to the end: the oldest goes first
    session.left.set(size, low);
    if (session.left.size > MAX_SIZES) session.left.delete(session.left.keys().next().value);
}

function noteWritten(session) {
    if (!session.wrote) return;
    session.wrote = false;
    const size = session.cols + "x" + (session.nudge ? session.rows - 1 : session.rows); // the PTY's size
    remember(session, size, session.left.get(size) ?? Infinity);
}

function restoreHeight(sessionId, session) {
    if (Sessions.get(sessionId) !== session || session.exitCode !== null) return;
    try {
        session.pty.resize(session.cols, session.rows);
    } catch (e) {
        // The same race as in negotiateNow. The PTY is still one row short, and the state still says so.
        ß.debug(`Terminal ${sessionId} resize failed: ${e.message}`);
        return;
    }

    noteWritten(session); // before the nudge ends
    session.nudge = null;
    remember(session, session.cols + "x" + session.rows, Infinity);
}

function negotiateNow(sessionId, session) {
    if (session.exitCode !== null) return;

    const negotiated = negotiate(session.viewerGeometry.values());
    if (!negotiated) return; // nobody is reporting a size — keep the one we have
    if (negotiated.cols === session.cols && negotiated.rows === session.rows) return;

    // Something was lower than `rows` when this is true, so one row less is at least 1.
    const nudge = session.left.get(negotiated.cols + "x" + negotiated.rows) < negotiated.rows;
    try {
        session.pty.resize(negotiated.cols, nudge ? negotiated.rows - 1 : negotiated.rows);
    } catch (e) {
        // The pty can exit between the guard above and this call; that is a race, not a defect.
        ß.debug(`Terminal ${sessionId} resize failed: ${e.message}`);
        return;
    }

    noteWritten(session); // before the size and the nudge change
    for (const [size, low] of session.left) session.left.set(size, Math.min(low, negotiated.rows));
    clearTimeout(session.nudge);
    session.nudge = nudge ? setTimeout(restoreHeight, NUDGE_MS, sessionId, session) : null;

    session.cols = negotiated.cols;
    session.rows = negotiated.rows;
    session.screen.resize(session.cols, session.rows);

    for (const sid of session.viewers.keys()) {
        // Optional: negotiation also runs from the selftest, which attaches fixture viewer ids that
        // are not sockets, and can run on a thread that has no io server at all.
        const socket = ß.io?.sockets?.sockets?.get(sid);
        if (socket) {
            socket.emit("terminal:Terminal:resized", { sessionId, cols: session.cols, rows: session.rows });
        }
    }
}

// Next tab position within a workspace — new terminals land at the right end of the strip.
function nextOrder(workspace) {
    let max = -1;
    for (const [id, session] of Sessions) {
        if (getWorkspaceName(id) !== workspace) continue;
        if (typeof session.order === "number" && session.order > max) max = session.order;
    }
    return max + 1;
}

export default async function () {
    return {
        list: () => list(),
        get: (sessionId) => get(sessionId),
    };
}

// Get session info without attaching
export function get(sessionId) {
    const session = Sessions.get(sessionId);
    if (!session) return null;
    return {
        sessionId,
        cwd: session.cwd,
        shell: session.shell,
        cols: session.cols,
        rows: session.rows,
        exitCode: session.exitCode,
        viewers: session.viewers.size,
        version: session.version,
        title: session.title,
        label: session.label,
        color: session.color,
        order: session.order,
    };
}

// List all active sessions, in tab order. `order` is per-workspace, so callers that filter the
// result down to one workspace (socket/Terminal.mjs does) get that workspace's strip order.
export function list() {
    const result = [];
    for (const [sessionId, session] of Sessions) {
        result.push({
            sessionId,
            cwd: session.cwd,
            shell: session.shell,
            exitCode: session.exitCode,
            viewers: session.viewers.size,
            title: session.title,
            label: session.label,
            color: session.color,
            order: session.order,
        });
    }
    result.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    return result;
}

// Push a workspace's session list to every socket bound to that workspace. Both the socket
// handler (after an explicit op) and the exit reaper — which has no socket to answer — go through
// here, so a session that disappears on its own still reaches every tab strip.
export function broadcastSessions(workspace) {
    if (!workspace) return;

    const sessions = list().filter((s) => getWorkspaceName(s.sessionId) === workspace);
    for (const socket of ß.io.sockets.sockets.values()) {
        if (socket.data?.workspace !== workspace) continue;
        socket.emit("terminal:Terminal:sessionsChanged", { sessions });
    }
}

// Extract workspace name from sessionId (format: "workspace:term:N"). The `.+` is greedy, so for a
// workspace name that itself contains ":term:" (e.g. "a:term:1" → session "a:term:1:term:5") it
// still returns the full owning workspace ("a:term:1"), which is why callers must compare this by
// EQUALITY, not by a startsWith prefix. (audit 2026-07-02 #005 review-fix)
export function getWorkspaceName(sessionId) {
    if (typeof sessionId !== "string") return null;
    const match = sessionId.match(/^(.+):term:\d+$/);
    return match ? match[1] : null;
}

// Create a new terminal session
export function create({ sessionId, cwd, shell, cols, rows }) {
    if (Sessions.has(sessionId)) {
        return { sessionId, exists: true };
    }

    // Geometry first, before anything is allocated: a refused spawn must leave no PTY, no session
    // record and no quota consumed. This is the same ingress attach and resize cross.
    const geometry = ingestGeometry(cols, rows);
    if (geometry.error) return { error: geometry.error };
    const spawnCols = geometry.absent ? DEFAULT_COLS : geometry.cols;
    const spawnRows = geometry.absent ? DEFAULT_ROWS : geometry.rows;

    // Cap concurrent PTYs. With #005's workspace authz the sessionId's workspace equals the
    // caller's, so the per-workspace cap is effectively a per-caller quota. (audit #011)
    if (Sessions.size >= MAX_SESSIONS_TOTAL) {
        return { error: "Too many terminal sessions" };
    }
    {
        const ws = getWorkspaceName(sessionId);
        if (ws) {
            let n = 0;
            for (const id of Sessions.keys()) if (getWorkspaceName(id) === ws) n++;
            if (n >= MAX_SESSIONS_PER_WORKSPACE) return { error: "Too many terminals in this workspace" };
        }
    }

    const shellPath = shell || DEFAULT_SHELL;
    const workingDir = cwd || ß.CWD;
    const workspace = getWorkspaceName(sessionId);


    const editorLinkbase = ß.EDITOR_LINKBASE || "https://" + ß.HOSTNAME + ":" + ß.SERVER_PORT;
    // FORCE_HYPERLINK: xterm.js renders OSC-8 links, but CLIs that detect support (supports-hyperlinks) do not
    // recognise this PTY and fall back to printing "text (url)".
    const env = { ...process.env, CODEPAD: "1", CODEPAD_LINKBASE: editorLinkbase, FORCE_HYPERLINK: "1" };
    // The PTY environment starts as a copy of process.env, so an inherited stale value would survive
    // a box with no mcp thread. Delete first, then set only what we actually derived.
    delete env.CODEPAD_MCP;
    const mcp = mcpEndpoint();
    if (mcp) env.CODEPAD_MCP = mcp;
    if (workspace) env.CODEPAD_WORKSPACE = workspace;

    let ptyProcess;
    try {
        ptyProcess = pty.spawn(shellPath, [], {
            name: "xterm-256color",
            cols: spawnCols,
            rows: spawnRows,
            cwd: workingDir,
            env,
        });
    } catch (err) {
        đ(err);
        ß.err(`Failed to spawn terminal: ${err.message}`);
        return { error: "Failed to spawn terminal: " + err.message };
    }

    const session = {
        pty: ptyProcess,
        // A headless copy of the terminal, fed every chunk and every resize in PTY order; attach sends
        // its snapshot. It also parses the OSC 0/1/2 titles, across chunk boundaries (see titleFromOutput).
        // outputBuffer is only the mirror log's raw tail.
        screen: createScreen(spawnCols, spawnRows, (title) => titleFromOutput(title)),
        outputBuffer: "",
        version: 0,
        viewers: new Map(), // sid -> { attached: timestamp }
        // sid -> the capacity that viewer last MEASURED and reported. Only validated values land
        // here, and an entry is dropped when its viewer detaches or disconnects; applyNegotiated
        // reduces the map to the session's shared geometry.
        viewerGeometry: new Map(),
        // The coalescing window of reportGeometry, or null: { timer, promise, resolve }.
        settling: null,
        // Shrink and return (see NUDGE_MS): output since the last resize; the sizes the program wrote at;
        // the timer that gives the PTY its real height back, or null.
        wrote: false,
        left: new Map(),
        nudge: null,
        // The last accepted query reply that named its query: { version, index } (see write).
        lastReply: null,
        cwd: workingDir,
        shell: shellPath,
        cols: spawnCols,
        rows: spawnRows,
        exitCode: null,
        exitSignal: null,
        title: null,
        // Manual tab decoration (see setLabel / setColor / reorder). `label` wins over the
        // OSC-parsed `title`, so a shell that keeps rewriting its title cannot undo a rename.
        label: null,
        color: null,
        order: nextOrder(workspace),
    };

    // A title the shell set (OSC 0/1/2), as the screen copy parses it out of the contiguous output: a
    // sequence split across PTY chunks, or ended by an ESC in one chunk and the backslash in the next,
    // still arrives whole. It runs inside screen.write, so the broadcast precedes the data that carried it.
    function titleFromOutput(title) {
        if (title === session.title) return;
        session.title = title;
        ß.debug(`Terminal ${sessionId} title changed to: ${title}`);
        for (const sid of session.viewers.keys()) {
            const socket = ß.io.sockets.sockets.get(sid);
            if (socket) {
                socket.emit("terminal:Terminal:titleChanged", { sessionId, title });
            }
        }
    }

    // Buffer output and broadcast to connected viewers
    ptyProcess.onData((data) => {
        session.screen.write(data);
        session.wrote = true;
        session.outputBuffer += data;
        session.version++;

        // Trim buffer if too large (keep last MAX_BUFFER_SIZE chars)
        if (session.outputBuffer.length > MAX_BUFFER_SIZE) {
            session.outputBuffer = session.outputBuffer.slice(-MAX_BUFFER_SIZE);
        }

        // Mirror terminal output to file
        mirrorOutput(sessionId, session.outputBuffer);

        // Broadcast to all viewers
        for (const sid of session.viewers.keys()) {
            const socket = ß.io.sockets.sockets.get(sid);
            if (socket) {
                socket.emit("terminal:Terminal:data", { sessionId, data, version: session.version });
            }
        }
    });

    ptyProcess.onExit(({ exitCode, signal }) => {
        session.exitCode = exitCode;
        session.exitSignal = signal;
        clearTimeout(session.nudge);

        // Notify all viewers
        for (const sid of session.viewers.keys()) {
            const socket = ß.io.sockets.sockets.get(sid);
            if (socket) {
                socket.emit("terminal:Terminal:exit", { sessionId, exitCode, signal });
            }
        }

        ß.debug(`Terminal session ${sessionId} exited with code ${exitCode}`);

        // Reap the dead session after a short retention window (so viewers can still display the
        // exit code / final output), then free its buffer + mirror file — like destroy(), minus the
        // pty.kill since it already exited. Without this, exited sessions accumulate forever. (audit #011)
        setTimeout(() => {
            if (Sessions.get(sessionId) !== session) return; // already gone / replaced
            Sessions.delete(sessionId);
            session.screen.dispose();
            const t = mirrorTimers.get(sessionId);
            if (t) { clearTimeout(t); mirrorTimers.delete(sessionId); }
            mirrorRemove(sessionId);
            // The reap happens on a timer, with no client asking for it — announce it, or every
            // open tab strip keeps a tab for a session the server no longer has.
            broadcastSessions(getWorkspaceName(sessionId));
        }, EXIT_RETENTION_MS);
    });

    Sessions.set(sessionId, session);

    // Create empty mirror file for new session
    mirrorOutputSync(sessionId, "");

    return { sessionId, cols: spawnCols, rows: spawnRows, created: true };
}

// What a (re-)attaching viewer writes into its fresh xterm: the screen snapshot at session.version, taken
// synchronously, so every chunk broadcast before this returns is in it and every later one follows it.
// A snapshot failure (an xterm internal that moved, see TerminalScreen.mjs) must not take the terminal
// away from the user: the viewer starts empty and live output continues.
function snapshot(sessionId, session) {
    try {
        return session.screen.snapshot();
    } catch (e) {
        ß.err(`Terminal ${sessionId} snapshot failed: ${e.message}`);
        return "";
    }
}

// Get or create a session, then attach
export function getOrCreate({ sessionId, cwd, shell, cols, rows, sid }) {
    // Validate BEFORE deciding anything, so an invalid attach can neither spawn a PTY nor mutate an
    // existing session's viewer set. Omitted geometry is legal: on a spawn it selects the documented
    // default, on an existing session the viewer does not count in the negotiation (which is what a
    // pane attaching while nobody can see it does — it has no measurement to offer).
    const geometry = ingestGeometry(cols, rows);
    if (geometry.error) return { error: geometry.error };

    // Create if doesn't exist
    if (!Sessions.has(sessionId)) {
        const createResult = create({ sessionId, cwd, shell, cols, rows });
        if (createResult.error) {
            return createResult;
        }
    }

    // Now attach
    const session = Sessions.get(sessionId);
    if (!session) {
        // This shouldn't happen, but just in case
        return { error: "Failed to create session" };
    }

    session.viewers.set(sid, { attached: Date.now() });

    // A measured attach is this viewer's first geometry report, and re-negotiates the session.
    if (!geometry.absent) {
        session.viewerGeometry.set(sid, { cols: geometry.cols, rows: geometry.rows });
        applyNegotiated(sessionId, session);
    } else if (session.viewerGeometry.delete(sid)) {
        applyNegotiated(sessionId, session);
    }

    return {
        sessionId,
        output: snapshot(sessionId, session),
        version: session.version,
        exitCode: session.exitCode,
        cols: session.cols,
        rows: session.rows,
        title: session.title,
    };
}

// Attach a socket to view/interact with a session
export function attach(sessionId, sid) {
    const session = Sessions.get(sessionId);
    if (!session) {
        return { error: "Session not found" };
    }

    session.viewers.set(sid, { attached: Date.now() });

    return {
        sessionId,
        output: snapshot(sessionId, session),
        version: session.version,
        exitCode: session.exitCode,
        cols: session.cols,
        rows: session.rows,
        title: session.title,
    };
}

// Set terminal title explicitly
export function setTitle(sessionId, title) {
    const session = Sessions.get(sessionId);
    if (!session) return { error: "Session not found" };

    session.title = title;

    // Broadcast to all viewers
    for (const sid of session.viewers.keys()) {
        const socket = ß.io.sockets.sockets.get(sid);
        if (socket) {
            socket.emit("terminal:Terminal:titleChanged", { sessionId, title });
        }
    }

    return { success: true, title };
}

// Set the manual tab label. An empty/blank label clears it, so the tab falls back to the
// shell-provided OSC title (and then to "Terminal N" on the client).
export function setLabel(sessionId, label) {
    const session = Sessions.get(sessionId);
    if (!session) return { error: "Session not found" };

    session.label = sanitizeLabel(label);

    return { success: true, label: session.label };
}

// Set the tab colour. The value is a palette KEY (see fun/tabColors.mjs), never a CSS colour —
// the client maps known keys to their own styling, so nothing client-supplied reaches CSS.
// socket/Terminal.mjs validates the key against the palette before calling this.
export function setColor(sessionId, color) {
    const session = Sessions.get(sessionId);
    if (!session) return { error: "Session not found" };

    session.color = typeof color === "string" && color ? color : null;

    return { success: true, color: session.color };
}

// Reorder one workspace's tabs. `sessionIds` is the new left-to-right order; ids the caller did
// not list (a session another collaborator created while the drag was in flight) keep their
// relative order and are appended, so a stale client can never drop a tab out of the strip.
export function reorder(workspace, sessionIds) {
    if (!workspace) return { error: "workspace is required" };
    if (!Array.isArray(sessionIds)) return { error: "sessionIds must be an array" };

    const owned = new Set([...Sessions.keys()].filter((id) => getWorkspaceName(id) === workspace));

    const listed = [];
    for (const id of sessionIds) if (owned.has(id) && !listed.includes(id)) listed.push(id);

    const rest = [...owned].filter((id) => !listed.includes(id)).sort((a, b) => (Sessions.get(a).order ?? 0) - (Sessions.get(b).order ?? 0));

    [...listed, ...rest].forEach((id, index) => {
        Sessions.get(id).order = index;
    });

    return { success: true };
}

// Detach a socket from a session (session keeps running)
export function detach(sessionId, sid) {
    const session = Sessions.get(sessionId);
    if (!session) return;

    session.viewers.delete(sid);
    // A viewer that left no longer constrains the shared size — re-negotiate so the remaining
    // viewers get the room back instead of staying letterboxed by a browser that is gone.
    if (session.viewerGeometry.delete(sid)) applyNegotiated(sessionId, session);
}

// Write data to terminal. `reply` marks bytes the viewer's xterm generated by itself in answer to
// something in the output (cursor position, device attributes, mode reports) rather than user input.
// Every attached viewer parses the same output and answers the same query, so the PTY takes the FIRST
// answer to each query, from whichever viewer sends it. User input from any viewer passes unchanged.
//
// `version` + `index` name the query a reply answers: the output chunk (the `version` of its `data`
// broadcast) and the reply's position among the replies that chunk produced. Every viewer parses the
// same chunks into the same replies in the same order, so a reply at or below the last accepted pair
// (`session.lastReply`) answers a query that already has its answer and is dropped.
//
// Decision: first answer wins, not a designated responder. A responder (the oldest viewer) let one stale
// viewer — a throttled background tab, another machine's forgotten window — leave every query
// unanswered while the focused viewer's answers were discarded, and a TUI waiting for its cursor
// position looks frozen. Focus reports (`\e[I`/`\e[O`) name no query: they report the sending viewer's
// own focus change and pass from any attached viewer.
export function write(sessionId, data, sid, reply = false, version = null, index = 0) {
    const session = Sessions.get(sessionId);
    if (!session) return { error: "Session not found" };
    if (session.exitCode !== null) return { error: "Session has exited" };

    if (reply) {
        if (!session.viewers.has(sid)) return { success: true, ignored: true };
        if (Number.isInteger(version) && Number.isInteger(index)) {
            const last = session.lastReply;
            if (last && (version < last.version || (version === last.version && index <= last.index))) return { success: true, ignored: true };
            session.lastReply = { version, index };
        }
    }

    session.pty.write(data);
    return { success: true };
}

// A viewer REPORTS the capacity it measured; it does not resize the session. The session's own
// geometry is whatever negotiation makes of every viewer's report, which is why this answers with the
// session's resulting size rather than the reported one — they differ whenever another viewer is
// smaller. Replaces the old `resize`, whose only validation was the socket layer's `!cols || !rows`.
//
// The report is recorded at once but negotiated only when RESIZE_SETTLE_MS pass without another report
// for this session, so a burst of reports is one pty.resize. The answer is a promise of the size that
// negotiation produced; every report of one window shares it. A refusal is answered at once.
export function reportGeometry(sessionId, sid, cols, rows) {
    const session = Sessions.get(sessionId);
    if (!session) return { error: "Session not found" };
    if (session.exitCode !== null) return { error: "Session has exited" };
    // Only an ATTACHED viewer negotiates. Without this, any socket authorized for the workspace
    // could shrink a session it is not looking at, and — the reachable-without-malice case — a
    // socket.io reconnect leaves the client believing it is attached while the server has already
    // dropped its old sid: its next report would enter under the NEW sid, move the PTY, and never
    // receive the `resized` broadcast (which iterates session.viewers). The entry would then sit in
    // viewerGeometry constraining everyone until that socket itself detached. A report from a
    // non-viewer is refused outright, so the geometry only ever reflects who is actually watching.
    if (!session.viewers.has(sid)) return { error: "Not attached to this session" };

    const geometry = ingestGeometry(cols, rows);
    if (geometry.error) return { error: geometry.error };
    // Unlike attach, a report with nothing in it is meaningless rather than permissive.
    if (geometry.absent) return { error: "cols and rows are required" };

    session.viewerGeometry.set(sid, { cols: geometry.cols, rows: geometry.rows });
    return settle(sessionId, session);
}

// Nobody looks at this viewer now: it stays attached for output but no longer counts in the negotiation,
// until its next report. Answers like reportGeometry; withdrawing twice is not an error.
export function withdrawGeometry(sessionId, sid) {
    const session = Sessions.get(sessionId);
    if (!session) return { error: "Session not found" };
    if (!session.viewers.has(sid)) return { error: "Not attached to this session" };
    if (!session.viewerGeometry.delete(sid)) return { success: true, cols: session.cols, rows: session.rows };
    return settle(sessionId, session);
}

function settle(sessionId, session) {
    if (!session.settling) {
        let resolve;
        const promise = new Promise((r) => { resolve = r; });
        session.settling = { timer: null, promise, resolve };
    }
    clearTimeout(session.settling.timer);
    session.settling.timer = setTimeout(() => {
        // Destroyed within the window: no PTY to resize, and nobody is told about a session that is gone.
        if (Sessions.get(sessionId) !== session) return session.settling?.resolve({ error: "Session not found" });
        applyNegotiated(sessionId, session);
    }, RESIZE_SETTLE_MS);

    return session.settling.promise;
}

// Destroy a session completely
export function destroy(sessionId) {
    const session = Sessions.get(sessionId);
    if (!session) return { error: "Session not found" };

    // Notify viewers before destroying
    for (const sid of session.viewers.keys()) {
        const socket = ß.io.sockets.sockets.get(sid);
        if (socket) {
            socket.emit("terminal:Terminal:destroyed", { sessionId });
        }
    }

    if (session.exitCode === null) {
        session.pty.kill();
    }

    Sessions.delete(sessionId);
    clearTimeout(session.nudge);
    session.screen.dispose();

    // Cancel any pending mirror write and remove mirror file
    const timer = mirrorTimers.get(sessionId);
    if (timer) { clearTimeout(timer); mirrorTimers.delete(sessionId); }
    mirrorRemove(sessionId);

    return { success: true };
}

// Disconnect a socket from all sessions (called on socket disconnect)
export function disconnect(sid) {
    for (const [sessionId, session] of Sessions) {
        if (session.viewers.has(sid)) {
            session.viewers.delete(sid);
        }
        // Same re-negotiation as detach: a dropped socket must not keep constraining the geometry.
        if (session.viewerGeometry.delete(sid)) applyNegotiated(sessionId, session);
    }
}

// The session's state as of `version`: a snapshot rebuilds the whole terminal, so `fromVersion` is
// ignored. Write it into an xterm of the session's size, then apply live data AFTER `version`.
export function pullOutput(sessionId, fromVersion) {
    const session = Sessions.get(sessionId);
    if (!session) return { error: "Session not found" };

    return {
        output: snapshot(sessionId, session),
        version: session.version,
        exitCode: session.exitCode,
    };
}
