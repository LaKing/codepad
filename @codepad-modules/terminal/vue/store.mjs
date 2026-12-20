// @DOC Pinia store for terminal sessions - syncs with server via socket
// Exports: create, attach, detach, destroy, list, sessions map

import { defineStore } from "pinia";
import { reactive, ref } from "vue";

import { Socket } from "@/socketio-client/Client.mjs";
const { $socket, connection } = Socket({ module: "#!ß module #!", source: "#!ß source #!" });

export const useTerminalStore = defineStore("terminal-store", () => {
    // Map: sessionId -> { output, version, exitCode, cols, rows, attached }
    const SessionsMap = reactive(new Map());
    const loading = ref(true);

    // Event listeners for real-time updates
    $socket.on("data", ({ sessionId, data, version }) => {
        if (SessionsMap.has(sessionId)) {
            const session = SessionsMap.get(sessionId);
            // Data is handled directly by Terminal component via its own listener
            session.version = version;
        }
    });

    $socket.on("exit", ({ sessionId, exitCode, signal }) => {
        if (SessionsMap.has(sessionId)) {
            const session = SessionsMap.get(sessionId);
            session.exitCode = exitCode;
            session.exitSignal = signal;
        }
    });

    $socket.on("destroyed", ({ sessionId }) => {
        SessionsMap.delete(sessionId);
    });

    $socket.on("resized", ({ sessionId, cols, rows }) => {
        if (SessionsMap.has(sessionId)) {
            const session = SessionsMap.get(sessionId);
            session.cols = cols;
            session.rows = rows;
        }
    });

    // Initialize - fetch list of existing sessions
    async function init() {
        await connection();
        $socket.emit("list", {}, ({ sessions, error }) => {
            if (error) {
                console.error("Failed to list terminals:", error);
                loading.value = false;
                return;
            }
            for (const session of sessions || []) {
                SessionsMap.set(session.sessionId, {
                    ...session,
                    attached: false,
                    output: "",
                });
            }
            loading.value = false;
        });
    }

    // Create a new terminal session
    async function create({ sessionId, cwd, shell, cols, rows }) {
        await connection();
        return new Promise((resolve) => {
            $socket.emit("create", { sessionId, cwd, shell, cols, rows }, (result) => {
                if (result.error) {
                    console.error("Failed to create terminal:", result.error);
                    resolve(result);
                    return;
                }
                SessionsMap.set(sessionId, {
                    sessionId,
                    output: result.output || "",
                    version: result.version || 0,
                    exitCode: result.exitCode,
                    cols: result.cols,
                    rows: result.rows,
                    attached: true,
                });
                resolve(result);
            });
        });
    }

    // Attach to an existing session (or create if it doesn't exist)
    async function attach({ sessionId, cwd, shell, cols, rows }) {
        await connection();
        return new Promise((resolve) => {
            $socket.emit("attach", { sessionId, cwd, shell, cols, rows }, (result) => {
                if (result.error) {
                    console.error("Failed to attach to terminal:", result.error);
                    resolve(result);
                    return;
                }
                SessionsMap.set(sessionId, {
                    sessionId,
                    output: result.output || "",
                    version: result.version || 0,
                    exitCode: result.exitCode,
                    cols: result.cols,
                    rows: result.rows,
                    attached: true,
                });
                resolve(result);
            });
        });
    }

    // Detach from a session (keeps running in background)
    async function detach(sessionId) {
        await connection();
        return new Promise((resolve) => {
            $socket.emit("detach", { sessionId }, (result) => {
                if (SessionsMap.has(sessionId)) {
                    SessionsMap.get(sessionId).attached = false;
                }
                resolve(result);
            });
        });
    }

    // Write input to terminal
    async function write(sessionId, data) {
        await connection();
        $socket.emit("write", { sessionId, data });
    }

    // Resize terminal
    async function resize(sessionId, cols, rows) {
        await connection();
        $socket.emit("resize", { sessionId, cols, rows });
    }

    // Destroy a session
    async function destroy(sessionId) {
        await connection();
        return new Promise((resolve) => {
            $socket.emit("destroy", { sessionId }, (result) => {
                if (!result.error) {
                    SessionsMap.delete(sessionId);
                }
                resolve(result);
            });
        });
    }

    // List all sessions
    function list() {
        return Array.from(SessionsMap.values());
    }

    // Get a specific session
    function get(sessionId) {
        return SessionsMap.get(sessionId);
    }

    // Check if session exists
    function has(sessionId) {
        return SessionsMap.has(sessionId);
    }

    // Get the raw socket for direct event handling (used by Terminal component)
    function getSocket() {
        return $socket;
    }

    // Wait for connection
    async function waitConnection() {
        return connection();
    }

    init();

    return {
        // State
        SessionsMap,
        loading,
        // Methods
        create,
        attach,
        detach,
        write,
        resize,
        destroy,
        list,
        get,
        has,
        getSocket,
        waitConnection,
    };
});
