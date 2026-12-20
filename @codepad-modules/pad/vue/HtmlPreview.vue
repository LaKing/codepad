<template>
    <div class="preview-scroll">
        <!-- Render untrusted file HTML inside a sandboxed iframe. Without allow-same-origin the
             document runs in an opaque origin, so any script in the previewed file cannot reach
             the app's authenticated session (cookies, same-origin requests) or DOM. -->
        <iframe class="html-preview" sandbox="allow-scripts" :srcdoc="rendered"></iframe>
    </div>
</template>

<script setup>
import { ref, watch, onMounted, onUnmounted } from "vue";
import { Socket } from "@/socketio-client/Client.mjs";

const { $socket, connection } = Socket({ module: "#!ß module #!", source: "Pad" });

const props = defineProps({
    pad: String,
});

const rendered = ref("");
let refreshTimer = null;

async function fetchAndRender() {
    await connection();
    $socket.emit("getDocument", { pad: props.pad }, ({ content, error }) => {
        if (error) return;
        rendered.value = content || "";
    });
}

onMounted(() => {
    fetchAndRender();
    refreshTimer = setInterval(fetchAndRender, 2000);
});

watch(() => props.pad, () => {
    fetchAndRender();
});

onUnmounted(() => {
    if (refreshTimer) clearInterval(refreshTimer);
});
</script>

<style>
.preview-scroll {
    height: 100%;
    overflow-y: auto;
}
.html-preview {
    display: block;
    width: 100%;
    height: 100%;
    border: none;
    background: #fff;
}
</style>
