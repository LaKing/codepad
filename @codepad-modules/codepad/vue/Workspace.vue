<template>
    <div v-if="isConnected && !workspaces.loading()" :key="route.params.workspace">
        <Toolbar :workspace :classed="classed" style="height: 50px" />
        <splitpanes
            class="default-theme"
            horizontal
            size="100%"
            :push-other-panes="false"
            style="height: calc(100vh - 50px)"
            @resize="splitterHeight = $event?.panes?.[0]?.size ?? splitterHeight"
            @resized="saveLayout('main', $event)"
        >
            <pane :size="layout.main" :inert="layout.main <= 0">
                <splitpanes @resized="saveLayout('side', $event)">
                    <pane :size="layout.side" :push-other-panes="false">
                        <Filetree :workspace :subtree="tree" :splitheight="splitterHeight" />
                        <CollaboratorsPanel :workspace="workspace" />
                    </pane>
                    <pane :size="100 - layout.side">
                        <Pad v-if="workspace.pad()" :key="workspace.pad()" :workspace :splitheight="splitterHeight" />
                        <div v-else>
                            <v-alert
                                class="pa-4 ma-5"
                                density="compact"
                                text="Please select a pad in the filetree to edit the content"
                                title="No Pad selected"
                                type="info"
                            ></v-alert>
                        </div>
                    </pane>
                </splitpanes>
            </pane>
            <pane :size="100 - layout.main">
                <BottomPanel
                    :workspace="route.params.workspace"
                    :workspaceRoot="workspace.root()"
                    :shared-tab="workspace.activeTab()"
                    @select-tab="(tab) => workspaces.at(route.params.workspace).setActiveTab(tab)"
                    :key="'bottom-' + route.params.workspace"
                >
                    <template #logs>
                        <Logs
                            :workspace
                            :key="route.params.workspace"
                        />
                    </template>
                </BottomPanel>
            </pane>
        </splitpanes>
    </div>
</template>

<script setup>
//route.params.workspace === socket.data.workspace

import { ref, reactive, onMounted, computed, watch, watchEffect } from "vue";

import { Socket } from "@/socketio-client/Client.mjs";
const { socketState } = Socket({ module: "#!ß module #!", source: "#!ß source #!" });

import { useWorkspaceStore } from "@/workspaces/store.mjs";
const workspaces = useWorkspaceStore();

import Toolbar from "@/toolbar/Toolbar.vue";
import Filetree from "@/filetree/Filetree.vue";

const isConnected = computed(() => socketState.isConnected);

const tree = ref({});

import Pad from "@/pad/Pad.vue";
import Logs from "@/logs/Logs.vue";
import BottomPanel from "@/terminal/BottomPanel.vue";
import CollaboratorsPanel from "@/presence/CollaboratorsPanel.vue";

const classed = ref(null);

import { useRouter, useRoute } from "vue-router";
const router = useRouter();
const route = useRoute();
const workspace = computed(() => workspaces.at(route.params.workspace));
workspaces.select(route.params.workspace);

// The tile sizes are shared workspace state (like the bottom-panel tab), so a reload restores them
// and collaborators on the same workspace see the same view. Both panes of a split are bound: a
// splitpanes pane only re-applies its OWN size prop, so the sibling must follow explicitly.
const layout = computed(() => workspace.value.layout());
// Live height of the editor area during a drag — the filetree and pad size themselves from it.
// Follows the shared layout whenever that changes (reload, or a collaborator's drag).
const splitterHeight = ref(layout.value.main);
watch(() => layout.value.main, (main) => (splitterHeight.value = main));
// Only on drag end (`resized`), never per mousemove. An event without a splitter index is a
// pane add/remove reflow, not a user's choice, so it is not broadcast.
function saveLayout(key, event) {
    const size = event?.panes?.[0]?.size;
    if (event?.index == null || !Number.isFinite(size)) return;
    if (Math.abs(size - layout.value[key]) < 0.01) return;
    workspace.value.setLayout({ ...layout.value, [key]: size });
}
// The workspace name prefixes the pad title, so workspaces can be told apart as browser tabs.
watchEffect(() => {
    const pad = workspace.value.pad();
    document.title = pad ? route.params.workspace + " - " + pad : route.params.workspace;
});

import { useTheme } from "vuetify";
const theme = useTheme();
</script>

<script>
export default {
    //link: "/codepad",
    path: "/workspace/:workspace",
    icon: "mdi-cookie",
    sort: 3000,
};
</script>
<style>
.scroll::-webkit-scrollbar {
    width: 10px;
}

.scroll::-webkit-scrollbar-thumb {
    background: rgb(var(--v-theme-primary));
    border-radius: 20px;
}

.scroll::-webkit-scrollbar-track {
    background: rgb(var(--v-theme-surface));
    border-radius: 20px;
}

::-webkit-scrollbar-corner {
    background: rgba(0, 0, 0, 0.5);
}
</style>
