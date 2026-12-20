<template>
    <v-card flat tile color="shade" class="pad-card">
        <v-toolbar :class="classed" color="surface" dense>
            <v-toolbar-title style="cursor: pointer">
                {{ getTitle() }}
            </v-toolbar-title>
            <span v-if="padPresence.length" class="presence-flags">
                <span v-for="user in padPresence" :key="user.sid" class="presence-flag" :style="{ backgroundColor: presenceStore.color(user.colorIndex) }" :title="user.username" @click="presenceStore.follow(user.sid)"></span>
            </span>
            <v-btn icon @click="copy">
                <v-icon>mdi-content-copy</v-icon>
            </v-btn>
            <v-btn icon @click="paste">
                <v-icon>mdi-content-paste</v-icon>
            </v-btn>
            <GitDialog :pad="pad()" />
            <v-btn icon @click="beautify()">
                <v-icon>mdi-code-braces-box</v-icon>
            </v-btn>
            <v-btn icon @click="run_handler()">
                <v-icon>mdi-run</v-icon>
            </v-btn>
            <v-btn v-if="isPreviewable" icon @click="showPreview = !showPreview">
                <v-icon>{{ showPreview ? 'mdi-pencil' : 'mdi-eye' }}</v-icon>
            </v-btn>
        </v-toolbar>
        <MarkdownPreview v-if="showPreview && previewType === 'markdown'" :pad="pad()" class="editor preview" />
        <HtmlPreview v-else-if="showPreview && previewType === 'html'" :pad="pad()" class="editor preview" />
        <ImagePreview v-else-if="showPreview && previewType === 'image'" :pad="pad()" class="editor preview" />
        <VideoPreview v-else-if="showPreview && previewType === 'video'" :pad="pad()" class="editor preview" />
        <CodemirrorPad v-else ref="editor" :pad="pad()" :line="line()" class="editor" />
        <v-dialog v-model="data.dialog">
            <v-card>
                <v-card-title class="headline">Results</v-card-title>
                <v-card-text>
                    <pre v-html="data.dialogtext"></pre>
                </v-card-text>
                <v-card-actions>
                    <v-btn text @click="data.dialog = false">Close</v-btn>
                </v-card-actions>
            </v-card>
        </v-dialog>
        <v-dialog v-model="alerting">
            <v-alert @click="alerting = false" density="compact" title="Error" :type="alertType">
                <pre>{{ alertMessage }}</pre>
            </v-alert>
        </v-dialog>
    </v-card>
</template>
<script setup>
import CodemirrorPad from "@/pad/CodemirrorPad.vue";
import MarkdownPreview from "@/pad/MarkdownPreview.vue";
import HtmlPreview from "@/pad/HtmlPreview.vue";
import ImagePreview from "@/pad/ImagePreview.vue";
import VideoPreview from "@/pad/VideoPreview.vue";
import GitDialog from "@/git/GitDialog.vue";
import { usePresenceStore } from "@/presence/store.mjs";

import { Socket } from "@/socketio-client/Client.mjs";
const { $socket, socketState } = Socket({ module: "#!ß module #!", source: "#!ß source #!" });

const presenceStore = usePresenceStore();

import { ref, toRefs, onMounted, onUnmounted, computed, watch, watchEffect, reactive } from "vue";
const props = defineProps({
    splitheight: Number,
    workspace: Object, // of functions
    pad: String,
    line: Number,
});

const alerting = ref(false);
const alertMessage = ref("");
const alertType = ref("info");

let count = 0;
function showAlert(message, type = "info") {
    alertMessage.value = message;
    alertType.value = type;
    alerting.value = true;
    count += 6;
}

  
const workspace = props.workspace;

const padPresence = computed(() => {
    const p = pad();
    if (!p) return [];
    return presenceStore.filePresence(p).filter((u) => u.sid !== socketState.sid);
});

const { splitheight } = toRefs(props);

//const { pad, number } = toRefs(props);

const editor = ref(null);
const showPreview = ref(false);

const imageExts = ["png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "svg"];
const videoExts = ["mp4", "webm", "ogg", "mov"];

const previewType = computed(() => {
    const p = pad();
    if (!p) return null;
    const ext = p.split(".").pop().toLowerCase();
    if (ext === "md") return "markdown";
    if (ext === "html" || ext === "htm") return "html";
    if (imageExts.includes(ext)) return "image";
    if (videoExts.includes(ext)) return "video";
    return null;
});

const isPreviewable = computed(() => previewType.value !== null);

const data = reactive({
    details: null,
    dialog: false,
});

let scrollToBottom = () => {};

function pad() {
    if (workspace) return workspace.pad();
    return props.pad;
}
  
const classed = ref("");
const beautify = () => {
    $socket.emit("prettier", { pad: pad() }, ({ mistakes }) => {
        if (!mistakes) return;
        showAlert(mistakes.codeFrame);
    });
};
const run_handler = () => {
    $socket.emit("file", { pad: pad() }, ({ msg }) => {
        data.dialog = true;
        data.dialogtext = msg;
    });
};

function isKeyPressed(e, key) {
    return e.key === key;
}

function handleKeypress(e) {
    if (isKeyPressed(e, "F2")) {
        e.preventDefault(); // Prevent default behavior
        beautify();
    }
}



function line() {
    if (workspace) return workspace.line() || 0;
    return props.line || 0;
}
  
function getTitle() {
    if (workspace) {
        if (workspace.line() != null) return workspace.pad() + " #" + workspace.line();
        return workspace.pad();
    }
    if (props.line != null) return props.pad + " #" + props.line;
    return props.pad;
}

async function copy() {
    const padPath = workspace ? workspace.pad() : props.pad;

    $socket.emit("getDocument", { pad: padPath }, ({ content, error }) => {
        if (error) return showAlert(error, "error");

        let textToCopy = content;
        //if (padPath.endsWith(".mjs")) textToCopy = `// FILE: ${padPath}\n\n${content}`;

        navigator.clipboard.writeText(textToCopy).catch((err) => {
            showAlert(`Failed to copy to clipboard: ${err}`, "error");
        });
    });
}

function paste() {
    navigator.clipboard
        .readText()
        .then((content) => {
            const padPath = workspace ? workspace.pad() : props.pad;
            $socket.emit("setDocument", { pad: padPath, content }, ({ err } = {}) => {
                if (err) return showAlert(err);
            });
        })
        .catch((err) => {
            showAlert("Failed to read clipboard: " + err.message);
        });
}

const alertTimer = setInterval(() => {
    if (count <= 0) alerting.value = false;
    else count--;
}, 1000);

onMounted(() => {
    window.addEventListener("keydown", handleKeypress);
});

// Standalone /srv pads show their file path; inside a workspace, Workspace.vue owns the title.
watchEffect(() => {
    if (!workspace) document.title = pad();
});

onUnmounted(() => {
    window.removeEventListener("keydown", handleKeypress);
    clearInterval(alertTimer);
});

</script>

<style scoped>
.pad-card {
    height: 100%;
    display: flex;
    flex-direction: column;
    overflow: hidden;
}
.editor {
    flex: 1;
    min-height: 0;
    overflow: hidden;
}
.editor.preview {
    overflow: auto;
}
.editor :deep(.cm-editor) {
    height: 100%;
}
.presence-flags {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    margin-right: 12px;
}
.presence-flag {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    display: inline-block;
    cursor: pointer;
}
.error {
    background: rgb(var(--v-theme-error)) !important;
}
.warning {
    background: rgb(var(--v-theme-warning)) !important;
}
</style>
