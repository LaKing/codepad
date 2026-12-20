<template>
    <div v-if="collaborators.length > 0" class="collaborators-panel">
        <div class="collaborators-header">
            <v-icon size="small">mdi-account-group</v-icon>
            <span class="ml-1">Online ({{ collaborators.length }})</span>
        </div>
        <div v-for="user in collaborators" :key="user.sid" class="collaborator-item button" @click="onFollow(user)">
            <span class="presence-dot" :style="{ backgroundColor: presenceStore.color(user.colorIndex) }"></span>
            <span class="collaborator-name">{{ user.username }}</span>
            <span v-if="fileName(user.pad)" class="collaborator-file">{{ fileName(user.pad) }}</span>
        </div>
    </div>
</template>

<script setup>
import { computed } from "vue";
import { usePresenceStore } from "@/presence/store.mjs";

const presenceStore = usePresenceStore();

const props = defineProps({
    workspace: Object,
});

const collaborators = computed(() => presenceStore.collaborators);

function fileName(pad) {
    if (!pad) return "";
    return pad.split("/").pop();
}

function onFollow(user) {
    if (!user.pad || !props.workspace) return;
    const root = props.workspace.root();
    if (root && user.pad.startsWith(root + "/")) {
        const relativePath = user.pad.slice(root.length + 1);
        props.workspace.open(relativePath);
    }
    presenceStore.follow(user.sid);
}
</script>

<style scoped>
.collaborators-panel {
    padding: 4px 8px;
    border-top: 1px solid rgba(var(--v-theme-on-backdrop), 0.12);
}
.collaborators-header {
    font-size: 11px;
    font-family: Monaco, "Lucida Console", monospace;
    color: rgba(var(--v-theme-on-backdrop), 0.5);
    padding: 4px 0;
    display: flex;
    align-items: center;
}
.collaborator-item {
    display: flex;
    align-items: center;
    padding: 3px 4px;
    font-family: Monaco, "Lucida Console", monospace;
    font-size: 12px;
    line-height: 16px;
    color: rgba(var(--v-theme-on-backdrop), 0.7);
    border-radius: 4px;
    cursor: pointer;
}
.collaborator-item:hover {
    background-color: rgba(var(--v-theme-primary), 0.2);
}
.presence-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    display: inline-block;
    margin-right: 6px;
    flex-shrink: 0;
}
.collaborator-name {
    flex-shrink: 0;
}
.collaborator-file {
    margin-left: 6px;
    opacity: 0.5;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
</style>
