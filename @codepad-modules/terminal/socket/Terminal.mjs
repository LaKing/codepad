// @DOC Socket handler for terminal sessions - manages PTY creation, input/output, geometry reports
// Events: attach, detach, write, resize, withdraw, destroy, setTitle, setLabel, setColor, reorder, list; handles disconnect cleanup
// Client geometry (attach + resize) is relayed unvalidated to the store's single ingress, which refuses it or negotiates it

export default async function ({ _id, sid, lang }) {
    const socket = ß.io.sockets.sockets.get(sid);
    const TerminalSessions = this.store.TerminalSessions;
    const tabColors = this.fun.tabColors();

    const error = (err) => {
        this.error(err);
        return { error: err };
    };

    // --- Server-side workspace authorization (audit 2026-07-02 #005 / #035) ---
    // Every op is keyed by a client-supplied sessionId of the form "<workspace>:term:<N>".
    // Except for detaching itself (see `detach`), a socket may only touch sessions of the workspace it is currently bound to
    // (socket.data.workspace, set + existence-checked by the workspaces `select`/`add` ops on
    // this same shared socket.io connection). This mirrors how toolbar/workspaces authorize and
    // makes the previously client-ONLY prefix filter (BottomPanel.vue) authoritative on the
    // server. Fail closed: no bound workspace ⇒ no access.
    const callerWorkspace = () => socket?.data?.workspace;
    // Compare the sessionId's OWNING workspace by EQUALITY, not a `${ws}:term:` prefix. A prefix
    // match collides: a socket bound to workspace "a" would match "a:term:1:term:5", which belongs
    // to the distinct workspace "a:term:1". getWorkspaceName() greedily extracts the true owner.
    // (audit 2026-07-02 #005 review-fix)
    const inWorkspace = (sessionId) => {
        const ws = callerWorkspace();
        return !!ws && TerminalSessions.getWorkspaceName(sessionId) === ws;
    };
    // Returns an error object when the op must be rejected, or null when authorized.
    const authorize = (sessionId) => {
        if (!sessionId) return error("sessionId is required");
        if (!inWorkspace(sessionId)) return error("Session is not in your workspace");
        return null;
    };

    // Session list scoped to a single workspace — never expose other workspaces' sessions.
    const sessionsFor = (ws) => {
        if (!ws) return [];
        return TerminalSessions.list().filter((s) => TerminalSessions.getWorkspaceName(s.sessionId) === ws);
    };

    // Fan the changed list out to the affected workspace only, and only to sockets bound to it —
    // never a global ß.io.emit, which would leak every session to everyone. Every op here is
    // authorized against the caller's workspace, so that is always the workspace that changed.
    // The store owns this so the exit reaper (no socket, no caller) can announce itself too.
    const broadcastSessionList = () => TerminalSessions.broadcastSessions(callerWorkspace());

    // Clean up on disconnect
    socket.on("disconnect", () => {
        TerminalSessions.disconnect(sid);
    });

    return {
        on: () => ({
            // Attach to session (creates if doesn't exist)
            attach: async ({ sessionId, cwd, shell, cols, rows }) => {
                const denied = authorize(sessionId);
                if (denied) return denied;

                // Check if session exists before getOrCreate to detect new creation
                const existed = !!TerminalSessions.get(sessionId);

                const result = TerminalSessions.getOrCreate({
                    sessionId,
                    cwd,
                    shell,
                    cols,
                    rows,
                    sid,
                });

                if (result.error) return error(result.error);
                if (!existed) broadcastSessionList();
                return result;
            },

            // Detach from session (keeps it running in background). The one op without workspace
            // authorization: a pane unmounts after its socket was bound to the next workspace, and a refused
            // detach left a viewer that held the session's size down. It removes only the caller's own viewer
            // and answers the same whether or not there was one.
            detach: async ({ sessionId }) => {
                if (!sessionId) return error("sessionId is required");
                TerminalSessions.detach(sessionId, sid);
                return { success: true };
            },

            // Write input to terminal. `reply` marks an automatic answer to a terminal query, which
            // the store accepts once per query, from the first viewer to answer; `version` + `index` name the query it answers.
            write: async ({ sessionId, data, reply, version, index }) => {
                const denied = authorize(sessionId);
                if (denied) return denied;
                const result = TerminalSessions.write(sessionId, data, sid, reply === true, version, index);
                if (result.error) return error(result.error);
                return result;
            },

            // Report this viewer's measured capacity. The op name is unchanged (wire-compatible),
            // but it is a REPORT, not a command: the store negotiates the shared geometry across
            // every viewer and broadcasts the result. No geometry check lives here — validation is
            // the store's single ingress (`ingestGeometry`), shared with attach and spawn, so there
            // is exactly one place that can accept or refuse a client-supplied size.
            resize: async ({ sessionId, cols, rows }) => {
                const denied = authorize(sessionId);
                if (denied) return denied;
                const result = await TerminalSessions.reportGeometry(sessionId, sid, cols, rows);
                if (result.error) return error(result.error);
                return result;
            },

            // Nobody can see this viewer now: it keeps getting output but stops counting in the negotiation.
            withdraw: async ({ sessionId }) => {
                const denied = authorize(sessionId);
                if (denied) return denied;
                const result = await TerminalSessions.withdrawGeometry(sessionId, sid);
                if (result.error) return error(result.error);
                return result;
            },

            // Destroy session completely
            destroy: async ({ sessionId }) => {
                const denied = authorize(sessionId);
                if (denied) return denied;
                const result = TerminalSessions.destroy(sessionId);
                if (result.error) return error(result.error);
                broadcastSessionList();
                return result;
            },

            // Set terminal title
            setTitle: async ({ sessionId, title }) => {
                const denied = authorize(sessionId);
                if (denied) return denied;
                if (title === undefined) return error("title is required");
                const result = TerminalSessions.setTitle(sessionId, title);
                if (result.error) return error(result.error);
                return result;
            },

            // Rename a tab. The label is shared state, so every viewer of the workspace gets the
            // new strip; passing null/"" clears it back to the shell-provided title.
            setLabel: async ({ sessionId, label }) => {
                const denied = authorize(sessionId);
                if (denied) return denied;
                const result = TerminalSessions.setLabel(sessionId, label ?? null);
                if (result.error) return error(result.error);
                broadcastSessionList();
                return result;
            },

            // Colour a tab. Only the predefined palette KEYS are accepted — a client must not be
            // able to push an arbitrary value into every collaborator's tab strip.
            setColor: async ({ sessionId, color }) => {
                const denied = authorize(sessionId);
                if (denied) return denied;
                const key = color === null || color === undefined || color === "" ? null : color;
                if (key !== null && !tabColors.includes(key)) return error("Unknown tab color");
                const result = TerminalSessions.setColor(sessionId, key);
                if (result.error) return error(result.error);
                broadcastSessionList();
                return result;
            },

            // Reorder the caller's own workspace tabs (drag-and-drop in the tab strip).
            // Every id is authorized individually, so the array cannot smuggle in a foreign session.
            reorder: async ({ sessionIds }) => {
                const ws = callerWorkspace();
                if (!ws) return error("Session is not in your workspace");
                if (!Array.isArray(sessionIds)) return error("sessionIds must be an array");
                for (const sessionId of sessionIds) {
                    const denied = authorize(sessionId);
                    if (denied) return denied;
                }
                const result = TerminalSessions.reorder(ws, sessionIds);
                if (result.error) return error(result.error);
                broadcastSessionList();
                return result;
            },

            // List the caller's own workspace sessions
            list: async () => {
                return { sessions: sessionsFor(callerWorkspace()) };
            },

            // Get session info
            get: async ({ sessionId }) => {
                const denied = authorize(sessionId);
                if (denied) return denied;
                const info = TerminalSessions.get(sessionId);
                if (!info) return error("Session not found");
                return info;
            },

            // Pull output (for reconnection)
            pull: async ({ sessionId, fromVersion }) => {
                const denied = authorize(sessionId);
                if (denied) return denied;
                const result = TerminalSessions.pullOutput(sessionId, fromVersion);
                if (result.error) return error(result.error);
                return result;
            },
        }),
    };
}
