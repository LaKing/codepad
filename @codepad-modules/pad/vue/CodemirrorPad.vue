<template>
    <div id="editor" ref="thatElement" @contextmenu.prevent.stop="onContextMenu"></div>
</template>

<script setup>
// CodemirrorPad.vue

import { ref, toRefs, onMounted, onBeforeUnmount, inject, watch } from "vue";
import { Socket } from "@/socketio-client/Client.mjs";
import { EditorView } from "@codemirror/view";
import { EditorState } from "@codemirror/state";
import { linter } from "@codemirror/lint";
import * as eslint from "eslint-linter-browserify";
import { esLint } from "@codemirror/lang-javascript";

// Import custom modules
import { getBasicSetup, getThemeExtensions, getLanguageExtensions } from "./codemirrorExtensions.mjs";
import { peerExtension } from "./collabExtension.mjs";
import { remoteCursorsExtension, setRemoteCursors } from "./remoteCursorsExtension.mjs";
import { usePresenceStore } from "@/presence/store.mjs";
import eslintConfig from "./eslintConfig.mjs";

const { $socket, connection } = Socket({ module: "#!ß module #!", source: "#!ß source #!" });

// Cross-module socket for presence
const { $socket: $presenceSocket, socketState } = Socket({ module: "presence", source: "Presence" });
const presenceStore = usePresenceStore();

const props = defineProps({
    pad: String,
    line: Number,
});

const { pad, line } = toRefs(props);
const thatElement = ref(null);
let view;
let cursorDebounceTimer = null;

const contextMenuState = inject("contextMenuState");

function getSelectedTextFromEditor() {
    if (!view) return "";
    const state = view.state;
    const { from, to } = state.selection.main;
    if (from === to) return "";
    return state.doc.sliceString(from, to);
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
        console.error("Failed to copy text: ", err);
    }
}

function onContextMenu(e) {
    const items = [];
    const selectedText = getSelectedTextFromEditor();

    if (selectedText) {
        const label = selectedText.length > 30 ? selectedText.substring(0, 30) + "..." : selectedText;
        items.push({
            icon: "mdi-content-copy",
            label: `Copy: "${label}"`,
            onClick: async () => {
                await copyToClipboard(selectedText);
                if (thatElement.value?.getBoundingClientRect().height > 0) view.focus();
            },
        });
        items.push({
            icon: "mdi-content-cut",
            label: `Cut: "${label}"`,
            onClick: async () => {
                await copyToClipboard(selectedText);
                const { from, to } = view.state.selection.main;
                view.dispatch({ changes: { from, to, insert: "" } });
                if (thatElement.value?.getBoundingClientRect().height > 0) view.focus();
            },
        });
    }

    items.push({
        icon: "mdi-content-paste",
        label: "Paste",
        onClick: async () => {
            try {
                const text = await navigator.clipboard.readText();
                if (text) {
                    const { from, to } = view.state.selection.main;
                    view.dispatch({ changes: { from, to, insert: text } });
                }
            } catch (err) {
                console.error("Failed to paste:", err);
            }
            if (thatElement.value?.getBoundingClientRect().height > 0) view.focus();
        },
    });

    items.push({ label: "Refresh", onClick: () => window.location.reload() });

    contextMenuState.x = e.clientX;
    contextMenuState.y = e.clientY;
    contextMenuState.items = items;
    contextMenuState.show = true;
}

const initPad = async (padName) => {
    await connection();

    $socket.emit("getDocument", { pad: padName }, ({ version, doc, readonly, err }) => {
        if (err) return alert("getDocument error:" + err);
        if (doc === undefined || version === undefined) return alert("Failed to load document or version.");

        const path = pad.value;
        const ext = path.split(".").pop().toLowerCase();

        // Assemble extensions
        const extensions = [
            ...getBasicSetup(),
            ...getLanguageExtensions(ext),
            ...getThemeExtensions(),
            ...peerExtension({ pad: padName, version, $socket }),
            ...remoteCursorsExtension(),
        ];

        // Cursor update listener — emits cursor position to presence server
        extensions.push(
            EditorView.updateListener.of((update) => {
                if (update.selectionSet || update.docChanged) {
                    if (cursorDebounceTimer) clearTimeout(cursorDebounceTimer);
                    cursorDebounceTimer = setTimeout(() => {
                        const sel = update.state.selection.main;
                        $presenceSocket.emit("cursor", { pad: padName, cursor: { head: sel.head, anchor: sel.anchor } });
                    }, 200);
                }
            }),
        );

        // Add ESLint linter if applicable
        if (["js", "mjs", "vue"].includes(ext)) {
            const esl = linter(esLint(new eslint.Linter(), eslintConfig(ext)));
            extensions.push(esl);
        }

        if (readonly) extensions.push(EditorState.readOnly.of(true));

        const state = EditorState.create({
            doc,
            extensions,
        });

        view = new EditorView({
            state,
            parent: thatElement.value,
        });

        // Listen for remote cursor updates
        const padPresenceHandler = ({ pad: presencePad, users }) => {
            if (presencePad !== padName || !view) return;
            const remoteCursors = users.filter((u) => u.sid !== socketState.sid);
            view.dispatch({ effects: setRemoteCursors.of(remoteCursors) });
        };
        $presenceSocket.on("padPresence", padPresenceHandler);

        // Store handler for cleanup
        view._presenceCleanup = () => {
            $presenceSocket.off("padPresence", padPresenceHandler);
        };

        const pos = doc.split("\n").slice(0, line.value).join("\n").length;
        view.dispatch({
            selection: { anchor: pos },
            effects: EditorView.scrollIntoView(pos),
        });
        if (thatElement.value?.getBoundingClientRect().height > 0) view.focus();

        // Emit initial cursor position
        $presenceSocket.emit("cursor", { pad: padName, cursor: { head: pos, anchor: pos } });
    });
};

onMounted(() => {
    initPad(pad.value);
});

// Watch follow target from presence store
watch(
    () => presenceStore.followTarget,
    (target) => {
        if (!target || !view) return;
        if (target.pad !== pad.value) return;
        if (target.cursor) {
            const pos = Math.min(target.cursor.head, view.state.doc.length);
            view.dispatch({ effects: EditorView.scrollIntoView(pos, { y: "start", yMargin: 5 }) });
        }
        presenceStore.clearFollowTarget();
    },
);

onBeforeUnmount(() => {
    $socket.emit("escape", { pad: pad.value }, () => {});
    $presenceSocket.emit("leave", {});
    if (cursorDebounceTimer) clearTimeout(cursorDebounceTimer);
    if (view) {
        if (view._presenceCleanup) view._presenceCleanup();
        view.destroy();
    }
});
</script>

<style>
#editor {
    height: 100%;
}
.remote-cursor-line {
    border-left: 2px solid;
    margin-left: -1px;
}
</style>
