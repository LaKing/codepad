<template>
    <div class="preview-scroll">
        <div class="markdown-preview" v-html="rendered" v-cmd="previewMenu" @contextmenu="onContextMenu"></div>
    </div>
</template>

<script setup>
import { ref, watch, onMounted, onUnmounted } from "vue";
import { marked } from "marked";
import DOMPurify from "dompurify";
import { Socket } from "@/socketio-client/Client.mjs";

const { $socket, connection } = Socket({ module: "#!ß module #!", source: "Pad" });

const props = defineProps({
    pad: String,
});

const rendered = ref("");
let refreshTimer = null;
let contextLinkHref = null;

function getSafeHref(target) {
    const el = target?.nodeType === 3 ? target.parentElement : target;
    const link = el?.closest?.("a[href]");
    if (!link) return null;
    try {
        const url = new URL(link.href);
        if (url.protocol === "http:" || url.protocol === "https:") return url.href;
    } catch {
        return null;
    }
    return null;
}

function onContextMenu(event) {
    contextLinkHref = getSafeHref(event.target);
}

function previewMenu() {
    const href = contextLinkHref;
    contextLinkHref = null;
    const items = [];
    if (href) {
        items.push({
            label: "Open in new window",
            icon: "mdi-open-in-new",
            onClick: () => window.open(href, "_blank", "noopener,noreferrer"),
        });
    }
    items.push({ label: "Refresh", onClick: () => window.location.reload() });
    return items;
}

async function fetchAndRender() {
    await connection();
    $socket.emit("getDocument", { pad: props.pad }, ({ content, error }) => {
        if (error) return;
        // Sanitize: file content is authored by any collaborator, so raw HTML in the
        // markdown (e.g. <img onerror=…>) must not execute in another user's session.
        rendered.value = DOMPurify.sanitize(marked.parse(content || ""));
    });
}

onMounted(() => {
    fetchAndRender();
    // Periodically refresh to pick up live edits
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
.markdown-preview {
    padding: 16px 24px;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    line-height: 1.6;
    color: rgb(var(--v-theme-on-surface));
}
.markdown-preview h1,
.markdown-preview h2,
.markdown-preview h3,
.markdown-preview h4,
.markdown-preview h5,
.markdown-preview h6 {
    margin-top: 1em;
    margin-bottom: 0.5em;
    font-weight: 600;
}
.markdown-preview h1 { font-size: 2em; border-bottom: 1px solid rgba(var(--v-theme-on-surface), 0.2); padding-bottom: 0.3em; }
.markdown-preview h2 { font-size: 1.5em; border-bottom: 1px solid rgba(var(--v-theme-on-surface), 0.1); padding-bottom: 0.3em; }
.markdown-preview h3 { font-size: 1.25em; }
.markdown-preview p { margin-bottom: 1em; }
.markdown-preview code {
    background: rgba(var(--v-theme-on-surface), 0.08);
    padding: 2px 6px;
    border-radius: 4px;
    font-size: 0.9em;
}
.markdown-preview pre {
    background: rgba(var(--v-theme-on-surface), 0.08);
    padding: 12px 16px;
    border-radius: 6px;
    overflow-x: auto;
    margin-bottom: 1em;
}
.markdown-preview pre code {
    background: none;
    padding: 0;
}
.markdown-preview blockquote {
    border-left: 4px solid rgba(var(--v-theme-on-surface), 0.2);
    margin: 0 0 1em 0;
    padding: 0.5em 1em;
    color: rgba(var(--v-theme-on-surface), 0.7);
}
.markdown-preview ul, .markdown-preview ol {
    padding-left: 2em;
    margin-bottom: 1em;
}
.markdown-preview li { margin-bottom: 0.25em; }
.markdown-preview table {
    border-collapse: collapse;
    margin-bottom: 1em;
    width: 100%;
}
.markdown-preview th, .markdown-preview td {
    border: 1px solid rgba(var(--v-theme-on-surface), 0.2);
    padding: 6px 12px;
    text-align: left;
}
.markdown-preview th {
    background: rgba(var(--v-theme-on-surface), 0.05);
    font-weight: 600;
}
.markdown-preview a {
    color: rgb(var(--v-theme-primary));
    text-decoration: none;
}
.markdown-preview a:hover { text-decoration: underline; }
.markdown-preview img { max-width: 100%; }
.markdown-preview hr {
    border: none;
    border-top: 1px solid rgba(var(--v-theme-on-surface), 0.2);
    margin: 1.5em 0;
}
</style>
