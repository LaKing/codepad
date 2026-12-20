<template>
    <v-card id="filetree" flat tile color="backdrop" class="filetree-card">
        <v-toolbar id="filetree-toolbar" dense color="surface">
            <FileDialog :workspace :pad="pad" />
            <div class="flex-grow-1 ml-4">
                <v-toolbar-title>{{ workspace.root() }}</v-toolbar-title>
            </div>
            <v-spacer></v-spacer>
            <v-btn icon @click="reloadFiletree" title="Reload filetree">
                <v-icon>mdi-refresh</v-icon>
            </v-btn>
        </v-toolbar>
        <Subtree :workspace ref="filetree" class="filetree scroll" :subtree="workspace.tree()" />
    </v-card>
</template>

<script setup>
import Subtree from "@/filetree/Subtree.vue";
import FileDialog from "@/filetree/FileDialog.vue";

import { ref } from "vue";

import { useWorkspaceStore } from "@/workspaces/store.mjs";
const workspaces = useWorkspaceStore();

const props = defineProps({
    subtree: Object,
    pad: String,
    splitheight: Number,
    workspace: Object, // with functions
});

function reloadFiletree() {
    workspaces.reload(props.workspace.name());
}

const filetree = ref(null);
</script>
<style scoped>
.filetree-card {
    height: 100%;
    display: flex;
    flex-direction: column;
    overflow: hidden;
}

.filetree {
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding-top: 10px;
    padding-left: 10px;
}
</style>
