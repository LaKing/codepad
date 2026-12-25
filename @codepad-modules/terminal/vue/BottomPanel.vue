<template>
    <div class="bottom-panel">
        <div class="panel-tabs">
            <div class="tab-list">
                <!-- Logs tab -->
                <div class="panel-tab" :class="{ active: resolvedTab === 'logs', flash: logsFlash }" @click="selectTab('logs')">
                    <v-icon size="small" class="mr-1">mdi-text-box-outline</v-icon>
                    <span class="tab-title">Logs</span>
                </div>

                <!-- Terminal tabs — draggable to reorder, double-click (or the context menu) to rename -->
                <div
                    v-for="session in sessions"
                    :key="session.id"
                    class="panel-tab"
                    :class="{
                        active: resolvedTab === session.id,
                        exited: session.exited,
                        flash: terminalFlash[session.id],
                        colored: !!tabColor(session.color),
                        dragging: dragId === session.id,
                        'drop-target': dropTargetId === session.id,
                    }"
                    :style="tabStyle(session)"
                    :draggable="renamingId !== session.id"
                    @click="onTerminalTabClick(session.id)"
                    @dblclick="startRename(session)"
                    @dragstart="onDragStart(session.id, $event)"
                    @dragover.prevent="onDragOver(session.id, $event)"
                    @drop.prevent="onDrop(session.id)"
                    @dragend="resetDrag"
                    v-cmd="() => tabMenu(session)"
                >
                    <v-icon size="small" class="mr-1">mdi-console</v-icon>
                    <input
                        v-if="renamingId === session.id"
                        :ref="(el) => setRenameRef(el)"
                        v-model="renameValue"
                        class="tab-rename"
                        :maxlength="MAX_LABEL_LENGTH"
                        @keydown.enter.prevent="commitRename"
                        @keydown.esc.prevent="cancelRename"
                        @blur="commitRename"
                        @click.stop
                        @mousedown.stop
                        @dblclick.stop
                    />
                    <span v-else class="tab-title">{{ tabLabel(session) }}</span>
                </div>
            </div>

            <!-- Close active terminal button -->
            <v-btn icon size="small" variant="text" @click="closeSession(resolvedTab)" title="Close terminal" :disabled="resolvedTab === 'logs'" v-show="resolvedTab !== 'logs'">
                <v-icon>mdi-close</v-icon>
            </v-btn>
            <!-- Add terminal button -->
            <v-btn icon size="small" variant="text" @click="createNewSession" title="New terminal">
                <v-icon>mdi-plus</v-icon>
            </v-btn>
        </div>

        <div class="panel-content">
            <!-- Logs content -->
            <div v-show="resolvedTab === 'logs'" class="content-pane">
                <slot name="logs"></slot>
            </div>

            <!--
                Terminal content. Deliberately NOT v-show: display:none takes the pane out of
                layout, and a terminal that is not laid out cannot measure itself — the fit addon
                reads getComputedStyle(parent).height, which is "auto" for a display:none parent.
                An inactive pane is hidden with `visibility` instead, so it keeps its exact
                geometry and a tab switch changes no dimension at all: nothing to re-measure,
                nothing to reflow, nothing to repaint differently. The logs pane above keeps
                v-show — it measures nothing.
            -->
            <div v-for="session in sessions" :key="session.id" class="content-pane" :class="{ 'pane-hidden': resolvedTab !== session.id }">
                <Terminal
                    :ref="(el) => setTerminalRef(session.id, el)"
                    :sessionId="session.id"
                    :cwd="terminalCwd"
                    :showHeader="false"
                    :active="resolvedTab === session.id"
                    @exit="onSessionExit(session.id, $event)"
                    @destroy="onSessionDestroy(session.id)"
                    @attach-error="onAttachError(session.id, $event)"
                    @activity="onTerminalActivity(session.id)"
                    @titleChange="onTitleChange(session.id, $event)"
                />
            </div>
        </div>
    </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted, onUnmounted, watch, nextTick } from "vue";
import Terminal from "./Terminal.vue";
import { TAB_COLORS, tabColor } from "./tabColors.mjs";
import { useLogsStore } from "@/logs/store.mjs";

import { Socket } from "@/socketio-client/Client.mjs";
const { $socket, connection } = Socket({ module: "terminal", source: "Terminal" });

const logsStore = useLogsStore();

const props = defineProps({
    workspace: { type: String, required: true },
    workspaceRoot: { type: String, default: null },
    // Shared bottom-panel selection from the collaborative workspace state. Drives the active
    // tab so a joining/refreshing user sees the same tab the session has selected.
    sharedTab: { type: String, default: "logs" },
});

const emit = defineEmits(["select-tab"]);

// Ensure we have a valid cwd for terminals
const terminalCwd = computed(() => props.workspaceRoot || null);

const sessions = ref([]);
const activeTab = ref(props.sharedTab || "logs");
const terminalRefs = ref({});

// What is actually rendered. The shared selection can name a session this client does not have:
// a terminal another collaborator just created and has not attached yet, one reaped while nobody
// was connected, or an id that never existed. Fall back to the logs pane rather than render a
// blank panel with no visibly selected tab.
//
// This deliberately does NOT write the fallback back to the shared state. A brand-new terminal is
// announced (setActiveTab) before its session exists on the server — the creating client selects
// the tab, and the PTY is only spawned when <Terminal> mounts and attaches — so "repairing" what
// looks unknown here would fight the collaborator who just opened it. The stale value is inert and
// is overwritten by the next real selection.
const resolvedTab = computed(() => (activeTab.value === "logs" || sessions.value.some((s) => s.id === activeTab.value) ? activeTab.value : "logs"));

// Route every tab change through here so the selection persists to the shared workspace
// state (the parent emits `setActiveTab`), which broadcasts it to all collaborators.
function selectTab(tab) {
    if (activeTab.value === tab) return;
    activeTab.value = tab;
    emit("select-tab", tab);
}

function onTerminalTabClick(id) {
    selectTab(id);

    nextTick(() => {
        if (renamingId.value || resolvedTab.value !== id) return;
        terminalRefs.value[id]?.focus?.();
    });
}

// Apply a selection made by another collaborator (or restored on join) without re-emitting.
watch(
    () => props.sharedTab,
    (tab) => {
        if (tab && tab !== activeTab.value) activeTab.value = tab;
    },
);

// A terminal pane returning to view needs no re-sync: it was laid out the whole time (see the
// pane-hidden class), so its content, cursor and scroll offset are exactly where they were. The
// `active` prop is what the component reacts to — it withdraws its geometry when the pane goes to
// the background and reports it, as measured then, when the pane returns.

// --- Tab decoration: label, colour, order ---------------------------------------------------
// All three are server-owned session state (store@servers/TerminalSessions.mjs) so every
// collaborator viewing the workspace sees the same strip. Local edits apply optimistically and
// are reconciled by the `sessionsChanged` broadcast the server sends after each change.

const MAX_LABEL_LENGTH = 64; // mirrors the server-side cap

function tabLabel(session) {
    return session.label || session.title || `Terminal ${session.id.split(":").pop()}`;
}

function tabStyle(session) {
    const color = tabColor(session.color);
    if (!color) return null;
    return { "--tab-color": color.hex, "--tab-text": color.text };
}

function setColor(id, key) {
    const session = sessions.value.find((s) => s.id === id);
    if (session) session.color = key;
    $socket.emit("setColor", { sessionId: id, color: key });
}

function setLabel(id, label) {
    const session = sessions.value.find((s) => s.id === id);
    if (session) session.label = label || null;
    $socket.emit("setLabel", { sessionId: id, label: label || null });
}

// --- Inline rename --------------------------------------------------------------------------

const renamingId = ref(null);
const renameValue = ref("");

let renameEl = null;

// Focus + select the rename field once, when it appears. The guard matters: a function ref is
// re-invoked on every re-render, and re-selecting on each keystroke would eat the typing.
function setRenameRef(el) {
    if (!el) {
        renameEl = null;
        return;
    }
    if (el === renameEl) return;
    renameEl = el;
    el.focus();
    el.select();
}

function startRename(session) {
    renamingId.value = session.id;
    renameValue.value = tabLabel(session);
}

// From the context menu, the rename has to start on a later macrotask: the menu restores focus to
// whatever was focused before it opened, immediately after running this action — that would blur
// the freshly opened input and commit the rename before a key could be pressed.
function startRenameFromMenu(session) {
    setTimeout(() => startRename(session), 0);
}

function commitRename() {
    const id = renamingId.value;
    if (!id) return; // already committed or cancelled (blur fires after both)
    renamingId.value = null;

    const session = sessions.value.find((s) => s.id === id);
    if (!session) return;

    // Enter pins exactly what is in the box; an empty box clears the label and falls back to the
    // shell title. Only a value identical to the current label is a no-op — a label that happens
    // to equal the shell title must still pin, or the next OSC update would silently replace it.
    const label = renameValue.value.trim();
    if (label === (session.label || "")) return;
    setLabel(id, label);
}

function cancelRename() {
    renamingId.value = null;
}

// --- Drag-and-drop reordering ---------------------------------------------------------------

const dragId = ref(null);
const dropTargetId = ref(null);

function onDragStart(id, event) {
    dragId.value = id;
    event.dataTransfer.effectAllowed = "move";
    // Firefox refuses to start a drag unless some data is set.
    event.dataTransfer.setData("text/plain", id);
}

function onDragOver(id, event) {
    if (!dragId.value || dragId.value === id) return;
    event.dataTransfer.dropEffect = "move";
    dropTargetId.value = id;
}

function onDrop(targetId) {
    const from = sessions.value.findIndex((s) => s.id === dragId.value);
    const to = sessions.value.findIndex((s) => s.id === targetId);
    resetDrag();
    if (from === -1 || to === -1 || from === to) return;

    const [moved] = sessions.value.splice(from, 1);
    sessions.value.splice(to, 0, moved);
    $socket.emit("reorder", { sessionIds: sessions.value.map((s) => s.id) });
}

function resetDrag() {
    dragId.value = null;
    dropTargetId.value = null;
}

// --- Tab context menu -----------------------------------------------------------------------

function tabMenu(session) {
    return [
        { label: "Rename", icon: "mdi-rename-box", onClick: () => startRenameFromMenu(session) },
        {
            label: "Color",
            icon: "mdi-palette",
            children: [
                ...TAB_COLORS.map((color) => ({
                    label: color.label,
                    icon: "mdi-circle",
                    color: color.hex,
                    onClick: () => setColor(session.id, color.key),
                })),
                { label: "Default", icon: "mdi-circle-off-outline", onClick: () => setColor(session.id, null) },
            ],
        },
        { divider: true },
        { label: "Close terminal", icon: "mdi-close", onClick: () => closeSession(session.id) },
    ];
}

function setTerminalRef(id, el) {
    if (el) {
        terminalRefs.value[id] = el;
    } else {
        delete terminalRefs.value[id];
    }
}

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

// Shape a server session record into the local tab model. The server is authoritative for
// label/colour/order, so these are always taken from it.
function fromServer(s, local = {}) {
    return Object.assign(local, {
        id: s.sessionId,
        title: s.title || null,
        label: s.label || null,
        color: s.color || null,
        order: s.order,
        exited: s.exitCode !== null && s.exitCode !== undefined,
        exitCode: s.exitCode,
        pending: false,
    });
}

// Resolves the workspace's sessions, or null when the server did not answer (error or timeout) —
// the caller must not read "no answer" as "no sessions".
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
                resolve(null);
                return;
            }

            const prefix = `${props.workspace}:term:`;
            const workspaceSessions = (serverSessions || []).filter((s) => s.sessionId.startsWith(prefix));

            resolve(workspaceSessions.map((s) => fromServer(s)));
        });

        setTimeout(() => {
            if (resolved) return;
            resolved = true;
            resolve(null);
        }, 2000);
    });
}

async function initSessions() {
    const existing = await fetchExistingSessions();
    if (!existing) return; // no answer — leave the shared selection alone rather than guessing

    if (existing.length > 0) {
        sessions.value = existing;
    }
    // The active tab comes from the shared workspace state (props.sharedTab) so all collaborators
    // — and this client on refresh — agree; don't auto-select here. A selection naming a session
    // this client does not have renders as logs via resolvedTab, without touching shared state.
}

function createNewSession() {
    const id = generateSessionId();
    const session = {
        id,
        title: null,
        label: null,
        color: null,
        order: sessions.value.length,
        exited: false,
        exitCode: null,
        // The server only learns about the session once <Terminal> mounts and attaches; until
        // then keep the tab out of the reconciliation that drops unknown sessions.
        pending: true,
    };
    sessions.value.push(session);
    selectTab(id);

    nextTick(() => {
        const termRef = terminalRefs.value[id];
        if (termRef?.focus) {
            termRef.focus();
        }
    });
}

function closeSession(id) {
    if (!sessions.value.some((s) => s.id === id)) return;

    $socket.emit("destroy", { sessionId: id });
    dropSession(id);
}

function onSessionExit(id, { exitCode }) {
    const session = sessions.value.find((s) => s.id === id);
    if (session) {
        session.exited = true;
        session.exitCode = exitCode;
    }
}

function onSessionDestroy(id) {
    dropSession(id);
}

// The server refused to create or attach the session (quota, spawn failure, authorization, a
// workspace this socket is not bound to). No broadcast will ever mention this id, and pending
// tabs are deliberately kept across reconciliation — so drop it here or it stays forever.
function onAttachError(id, { error }) {
    console.error("Terminal attach failed:", id, error);
    dropSession(id);
}

// Remove a tab locally and move the selection off it. Shared by close / destroy / attach failure.
function dropSession(id) {
    const index = sessions.value.findIndex((s) => s.id === id);
    if (index === -1) return;

    if (renamingId.value === id) cancelRename();
    sessions.value.splice(index, 1);

    if (activeTab.value === id) {
        if (sessions.value.length > 0) {
            const newIndex = Math.min(index, sessions.value.length - 1);
            selectTab(sessions.value[newIndex].id);
        } else {
            selectTab("logs");
        }
    }
}

// Listen for session changes from other clients. This is the single path through which a
// rename, a recolour, a reorder or a create/destroy by any collaborator reaches this client —
// the server list is already in tab order, so adopting it wholesale keeps the strips identical.
function onSessionsChanged({ sessions: serverSessions }) {
    const prefix = `${props.workspace}:term:`;
    const workspaceSessions = (serverSessions || []).filter((s) => s.sessionId.startsWith(prefix));
    const serverIds = new Set(workspaceSessions.map((s) => s.sessionId));

    const local = new Map(sessions.value.map((s) => [s.id, s]));
    const merged = workspaceSessions.map((s) => fromServer(s, local.get(s.sessionId) || {}));

    // Keep locally created tabs whose attach has not reached the server yet.
    const pending = sessions.value.filter((s) => s.pending && !serverIds.has(s.id));

    // Move off a tab that was closed under us — but only one we actually HAD. An active id we have
    // never seen belongs to a collaborator's brand-new terminal (selected before it is attached);
    // taking the selection off it would fight them. Unknown ids simply render as logs (resolvedTab).
    const removedActive =
        activeTab.value !== "logs" && local.has(activeTab.value) && !serverIds.has(activeTab.value) && !pending.some((s) => s.id === activeTab.value);
    sessions.value = [...merged, ...pending];
    if (removedActive) {
        selectTab(sessions.value.length > 0 ? sessions.value[0].id : "logs");
    }
}

onMounted(() => {
    initSessions();
    $socket.on("sessionsChanged", onSessionsChanged);
});

onUnmounted(() => {
    $socket.off("sessionsChanged", onSessionsChanged);
});

watch(
    () => props.workspace,
    () => {
        sessions.value = [];
        activeTab.value = "logs";
        cancelRename();
        resetDrag();
        initSessions();
    },
);

// Activity flash for inactive tabs — uses CSS transition with debounced on/off
const logsFlash = ref(false);
const terminalFlash = reactive({});
const flashTimers = {};

function flash(key, setter) {
    setter(true);
    if (flashTimers[key]) clearTimeout(flashTimers[key]);
    flashTimers[key] = setTimeout(() => {
        setter(false);
        delete flashTimers[key];
    }, 200);
}

function onTitleChange(sessionId, newTitle) {
    const session = sessions.value.find((s) => s.id === sessionId);
    if (session) session.title = newTitle;
}

function onTerminalActivity(sessionId) {
    if (resolvedTab.value === sessionId) return; // don't flash the pane the user is looking at
    flash(sessionId, (v) => (terminalFlash[sessionId] = v));
}

watch(
    () => logsStore.activity,
    () => {
        if (resolvedTab.value === "logs") return;
        flash("logs", (v) => (logsFlash.value = v));
    },
);

defineExpose({ createNewSession });
</script>

<style scoped>
.bottom-panel {
    display: flex;
    flex-direction: column;
    height: 100%;
    background: #1e1e1e;
}

.panel-tabs {
    display: flex;
    align-items: center;
    background: rgb(var(--v-theme-surface));
    border-bottom: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
    min-height: 36px;
    padding: 0 4px;
}

.tab-list {
    display: flex;
    flex: 1;
    overflow-x: auto;
    gap: 2px;
}

.panel-tab {
    display: flex;
    align-items: center;
    padding: 4px 12px;
    background: rgba(var(--v-theme-on-surface), 0.05);
    border-radius: 4px 4px 0 0;
    cursor: pointer;
    font-size: 12px;
    color: rgba(var(--v-theme-on-surface), 0.6);
    white-space: nowrap;
    transition: background 0.5s ease-out, color 0.5s ease-out;
}

.panel-tab:hover {
    background: rgba(var(--v-theme-on-surface), 0.1);
    color: rgba(var(--v-theme-on-surface), 0.87);
}

.panel-tab.active {
    background: #1e1e1e;
    color: #ffffff;
    border-bottom: 2px solid rgb(var(--v-theme-primary));
}

.panel-tab.exited {
    color: rgb(var(--v-theme-error));
}

.tab-title {
    overflow: hidden;
    text-overflow: ellipsis;
}

/* Inline rename field — sized to the text, styled to disappear into the tab. */
.tab-rename {
    width: 12ch;
    min-width: 60px;
    background: rgba(var(--v-theme-on-surface), 0.12);
    border: 1px solid rgb(var(--v-theme-primary));
    border-radius: 2px;
    color: inherit;
    font: inherit;
    padding: 0 4px;
    outline: none;
}

/* --- Tab colour: `colored` tabs carry --tab-color/--tab-text from tabStyle() ---------------- */
/* These come after .exited so a coloured tab keeps a readable contrast; the exit is then shown
   by striking the title through instead of by the error colour. */
.panel-tab.colored,
.panel-tab.colored:hover {
    background: var(--tab-color);
    color: var(--tab-text);
}

.panel-tab.colored:not(.active) {
    opacity: 0.7;
}

.panel-tab.colored:not(.active):hover {
    opacity: 0.85;
}

.panel-tab.colored.exited .tab-title {
    text-decoration: line-through;
}

/* --- Drag to reorder ------------------------------------------------------------------------ */
.panel-tab.dragging {
    opacity: 0.4;
}

.panel-tab.drop-target {
    box-shadow: inset 0 0 0 1px rgb(var(--v-theme-primary));
}

.panel-content {
    flex: 1;
    position: relative;
    overflow: hidden;
    display: flex;
    flex-direction: column;
}

.content-pane {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    bottom: 0;
    overflow: hidden;
}

.content-pane > * {
    height: 100%;
    width: 100%;
}

/* An inactive terminal pane. `visibility: hidden` keeps the element in layout — same box, same
   computed styles, so xterm's cell measurement and the fit addon stay real — while removing it
   from paint, from hit-testing and from the tab order. `display: none` (v-show) would collapse
   the box and make every measurement taken there meaningless. Every .content-pane is
   position:absolute inset:0, so the hidden ones share the visible one's exact geometry. */
.content-pane.pane-hidden {
    visibility: hidden;
    pointer-events: none;
}

.panel-tab.flash:not(.active) {
    background: rgb(var(--v-theme-on-surface));
    color: rgb(var(--v-theme-surface));
    transition: none;
}
</style>
