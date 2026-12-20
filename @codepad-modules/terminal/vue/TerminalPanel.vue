<template>
    <div class="terminal-panel">
        <div class="terminal-tabs">
            <div class="tab-list">
                <div
                    v-for="(session, index) in sessions"
                    :key="session.id"
                    class="terminal-tab"
                    :class="{ active: activeSession === session.id, exited: session.exited }"
                    @click="selectSession(session.id)"
                >
                    <v-icon size="small" class="mr-1">mdi-console</v-icon>
                    <span class="tab-title">{{ session.title || `Terminal ${session.id.split(":").pop()}` }}</span>
                </div>
            </div>
            <v-btn icon size="small" variant="text" @click="closeSession(activeSession)" title="Close terminal" :disabled="!activeSession" v-show="activeSession">
                <v-icon>mdi-close</v-icon>
            </v-btn>
            <v-btn icon size="small" variant="text" @click="createNewSession" title="New terminal">
                <v-icon>mdi-plus</v-icon>
            </v-btn>
        </div>
        <div class="terminal-content">
            <Terminal
                v-for="session in sessions"
                :key="session.id"
                v-show="activeSession === session.id"
                :ref="(el) => setTerminalRef(session.id, el)"
                :sessionId="session.id"
                :cwd="workspaceRoot"
                :title="session.title"
                :showHeader="false"
                @exit="onSessionExit(session.id, $event)"
                @destroy="onSessionDestroy(session.id)"
                @titleChange="onTitleChange(session.id, $event)"
            />
            <div v-if="sessions.length === 0" class="no-terminals">
                <span class="hint-text">Click + to open a terminal</span>
            </div>
        </div>
    </div>
</template>

<script setup>
import { ref, onMounted, watch, nextTick } from "vue";
import Terminal from "./Terminal.vue";

import { Socket } from "@/socketio-client/Client.mjs";
// Use "Terminal" as source to match the server socket handler channel
const { $socket, connection } = Socket({ module: "terminal", source: "Terminal" });

const props = defineProps({
    workspace: { type: String, required: true },
    workspaceRoot: { type: String, default: null },
});

// Track terminal sessions for this workspace
const sessions = ref([]);
const activeSession = ref(null);
const terminalRefs = ref({});

function setTerminalRef(id, el) {
    if (el) {
        terminalRefs.value[id] = el;
    } else {
        delete terminalRefs.value[id];
    }
}

// Generate deterministic session ID based on workspace and index
function generateSessionId() {
    const prefix = `${props.workspace}:term:`;
    let maxIndex = 0;
    for (const session of sessions.value) {
        if (session.id.startsWith(prefix)) {
            const idx = parseInt(session.id.slice(prefix.length), 10);
            if (!isNaN(idx) && idx > maxIndex) {
                maxIndex = idx;
            }
        }
    }
    return `${prefix}${maxIndex + 1}`;
}

// Fetch existing sessions for this workspace from server
async function fetchExistingSessions() {
    await connection();

    return new Promise((resolve) => {
        let resolved = false;

        $socket.emit("list", {}, (response) => {
            if (resolved) return;
            resolved = true;

            const { sessions: serverSessions, error } = response || {};

            if (error) {
                console.error("Failed to list terminals:", error);
                resolve([]);
                return;
            }

            // Filter sessions belonging to this workspace
            const prefix = `${props.workspace}:term:`;
            const workspaceSessions = (serverSessions || []).filter(s => s.sessionId.startsWith(prefix));

            // Restore sessions
            const restored = workspaceSessions.map((s, index) => ({
                id: s.sessionId,
                title: s.title || null,
                exited: s.exitCode !== null && s.exitCode !== undefined,
                exitCode: s.exitCode,
            }));

            resolve(restored);
        });

        // Timeout fallback in case callback doesn't fire
        setTimeout(() => {
            if (resolved) return;
            resolved = true;
            resolve([]);
        }, 2000);
    });
}

async function initSessions() {
    const existing = await fetchExistingSessions();

    if (existing.length > 0) {
        sessions.value = existing;
        activeSession.value = existing[0].id;
    }
}

function createNewSession() {
    const id = generateSessionId();
    const session = {
        id,
        title: null,
        exited: false,
        exitCode: null,
    };
    sessions.value.push(session);
    activeSession.value = id;

    // Focus terminal after render
    nextTick(() => {
        const termRef = terminalRefs.value[id];
        if (termRef?.focus) {
            termRef.focus();
        }
    });
}

function selectSession(id) {
    activeSession.value = id;
    nextTick(() => {
        const termRef = terminalRefs.value[id];
        // Re-sync the pane that just became visible (see Terminal.activated), then focus it.
        termRef?.activated?.();
        if (termRef?.focus) {
            termRef.focus();
        }
    });
}

function closeSession(id) {
    const index = sessions.value.findIndex((s) => s.id === id);
    if (index === -1) return;

    // Destroy the session on the server
    $socket.emit("destroy", { sessionId: id });

    sessions.value.splice(index, 1);

    // Select another session if the closed one was active
    if (activeSession.value === id) {
        if (sessions.value.length > 0) {
            const newIndex = Math.min(index, sessions.value.length - 1);
            activeSession.value = sessions.value[newIndex].id;
        } else {
            activeSession.value = null;
        }
    }
}

function onTitleChange(id, newTitle) {
    const session = sessions.value.find((s) => s.id === id);
    if (session) session.title = newTitle;
}

function onSessionExit(id, { exitCode }) {
    const session = sessions.value.find((s) => s.id === id);
    if (session) {
        session.exited = true;
        session.exitCode = exitCode;
    }
}

function onSessionDestroy(id) {
    const index = sessions.value.findIndex((s) => s.id === id);
    if (index === -1) return;

    sessions.value.splice(index, 1);

    if (activeSession.value === id) {
        if (sessions.value.length > 0) {
            const newIndex = Math.min(index, sessions.value.length - 1);
            activeSession.value = sessions.value[newIndex].id;
        } else {
            activeSession.value = null;
        }
    }
}

// Fetch existing sessions on mount
onMounted(() => {
    initSessions();
});

// Watch for workspace changes
watch(
    () => props.workspace,
    () => {
        sessions.value = [];
        activeSession.value = null;
        initSessions();
    }
);

// Expose method to create terminal programmatically
defineExpose({ createNewSession, selectSession });
</script>

<style scoped>
.terminal-panel {
    display: flex;
    flex-direction: column;
    height: 100%;
    background: #1e1e1e;
}

.terminal-tabs {
    display: flex;
    align-items: center;
    background: #252526;
    border-bottom: 1px solid #3c3c3c;
    min-height: 36px;
    padding: 0 4px;
}

.tab-list {
    display: flex;
    flex: 1;
    overflow-x: auto;
    gap: 2px;
}

.terminal-tab {
    display: flex;
    align-items: center;
    padding: 4px 8px;
    background: #2d2d2d;
    border-radius: 4px 4px 0 0;
    cursor: pointer;
    font-size: 12px;
    color: #969696;
    min-width: 100px;
    max-width: 200px;
}

.terminal-tab:hover {
    background: #3c3c3c;
    color: #cccccc;
}

.terminal-tab.active {
    background: #1e1e1e;
    color: #ffffff;
    border-bottom: 2px solid rgb(var(--v-theme-primary));
}

.terminal-tab.exited {
    color: #f48771;
}

.tab-title {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.terminal-content {
    flex: 1;
    position: relative;
    overflow: hidden;
}

.no-terminals {
    display: flex;
    align-items: center;
    justify-content: center;
    height: 100%;
    color: #808080;
}

.hint-text {
    font-size: 13px;
    opacity: 0.7;
}
</style>
