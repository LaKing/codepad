<template>
    <div class="children filetree">
        <div v-for="(d, p) in subtree" :key="p">
            <div
                class="item button highlight"
                :class="{ readonly: d.readonly, excluded: d.excluded }"
                :title="getTitle(p, d)"
                @contextmenu.stop.prevent="contextmenu($event, p, d)"
                @click.stop="click(d, p)"
            >
                <v-icon v-if="d.dir && d.excluded">mdi-folder-hidden</v-icon>

                <v-icon v-if="d.dir && !d.excluded && !d.tree && !d.readonly">mdi-folder</v-icon>
                <v-icon v-if="d.dir && !d.excluded && !d.tree && d.readonly">mdi-folder-outline</v-icon>

                <v-icon v-if="d.dir && !d.excluded && d.tree && !d.readonly">mdi-folder-open</v-icon>
                <v-icon v-if="d.dir && !d.excluded && d.tree && d.readonly">mdi-folder-open-outline</v-icon>

                <v-icon v-if="d.file && !atPad(p) && !d.readonly">mdi-file</v-icon>
                <v-icon v-if="d.file && !atPad(p) && d.readonly">mdi-file-outline</v-icon>

                <v-icon class="file-edit" v-if="d.file && atPad(p) && !d.readonly">mdi-file-edit</v-icon>
                <v-icon class="file-edit" v-if="d.file && atPad(p) && d.readonly">mdi-file-edit-outline</v-icon>

                {{ getName(p) }}
                <span v-for="(user, idx) in getPresence(p)" :key="idx" class="presence-dot" :style="{ backgroundColor: presenceStore.color(user.colorIndex) }"></span>
            </div>
            <Subtree :workspace v-if="d.tree" :subtree="d.tree" />
        </div>
    </div>
</template>

<script setup>
//                onmouseover="this.style.color='red'; //window.getComputedStyle(document.getElementById('filetree'),null).getPropertyValue('color');"
//                onmouseout="this.style.color=''"

import { ref, toRefs } from "vue";
import Subtree from "@/filetree/Subtree.vue";
import { usePresenceStore } from "@/presence/store.mjs";

import { Socket } from "@/socketio-client/Client.mjs";
const { $socket } = Socket({ module: "#!ß module #!", source: "#!ß source #!" });

const presenceStore = usePresenceStore();

const props = defineProps({
    workspace: Object, // with functions
    subtree: Object,
});

const { subtree } = toRefs(props);

const getName = (p) => {
    return p.split("/").pop();
};

// An excluded directory (files store exclusion rules) exists on disk but its content is never indexed:
// generated output, data stores, vendor trees. Say so — and which rule — instead of looking empty.
const getTitle = (p, d) => {
    if (d.excluded) return getName(p) + " — contents not shown (generated, data or vendor directory; rule " + d.excluded + ")";
    if (d.readonly) return getName(p) + " — read-only";
    return undefined;
};

const getPresence = (relativePath) => {
    const absolutePath = props.workspace.root() + "/" + relativePath;
    return presenceStore.filePresence(absolutePath);
};

const contextmenu = (event, entity, details) => {
    // The server returns a null url when it refuses (unknown workspace, or the workspace store is at
    // capacity). Opening a blank tab on failure is worse than doing nothing.
    if (details.dir)
        return $socket.emit("opendir", { dir: entity }, ({ url } = {}) => {
            if (url) window.open(url, "_blank");
        });
    if (details.file)
        return $socket.emit("openfile", { file: entity }, ({ url } = {}) => {
            if (url) window.open(url, "_blank");
        });
};

const atPad = (path) => {
    return props.workspace.root() + "/" + path === props.workspace.pad();
};

const click = async (details, path) => {
    // Excluded directories never expand: their content is not in the registry.
    if (details.dir && !details.excluded) props.workspace.toggle(path, details);
    if (details.file) if (details.editable) props.workspace.open(path, details);
};
</script>

<style scoped>
/*.active {
    background: #f00;
}*/
.filetree {
    /*box-shadow: 0 2px 2px rgba(0, 0, 0, 0.24), 0 0 2px rgba(0, 0, 0, 0.12);*/
    margin: 0 0 10px 0;
    padding: 10;
}
.filetree .item {
    white-space: nowrap;
    display: block;
    font-family: Monaco, "Lucida Console", monospace;
    line-height: 16px;
    transition:
        background-color 0.1s,
        color 0.1s;
    color: rgba(var(--v-theme-on-backdrop), 0.7);
    padding-left: 4px;
}
/* Excluded directories are dimmed like read-only ones but upright, so the two stay distinguishable;
   the mdi-folder-hidden icon carries the meaning. Hover still restores full contrast. */
.filetree .item.excluded {
    color: rgba(var(--v-theme-on-backdrop), 0.42);
}
/* Read-only entries stay fully visible and clickable — they are only dimmed, and paired with the
   outline icon variants above, so "I cannot write here" reads at a glance instead of on failure.
   The :hover rule below carries more specificity, so hovering restores full contrast. */
.filetree .item.readonly {
    color: rgba(var(--v-theme-on-backdrop), 0.42);
    font-style: italic;
}
.filetree .children {
    padding-left: 24px;
    position: relative;
    overflow: hidden;
}
.button {
    cursor: pointer;
}
.filetree .file-edit {
    /*color: rgba(var(--v-theme-on-backdrop), 0.75);*/
}

.filetree .item.highlight:hover {
    background-color: rgba(var(--v-theme-primary), 1);
    color: rgba(var(--v-theme-on-primary), 1);
    border-radius: 8px 8px 8px 8px;
}
.presence-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    display: inline-block;
    margin-left: 3px;
    vertical-align: middle;
}
</style>
