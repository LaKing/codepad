<template>
    <v-card class="mx-auto d-flex flex-column" max-width="1500" style="height: 100vh;">
        <v-app-bar color="primary" density="compact" style="flex: 0 0 auto;">
            <template v-slot:prepend>
                <AddWorkspaceDialog />
            </template>
            <v-app-bar-title>Workspaces</v-app-bar-title>
            <v-btn icon @click="workspaces.reloadAll()" title="Rescan all projects and files">
                <v-icon>mdi-refresh</v-icon>
            </v-btn>
            <ThemeToggleButton />
        </v-app-bar>
        <v-main style="flex: 1 1 auto; overflow-y: auto">
            <v-container style="padding-bottom: 100px;">
                <ProjectProblems />
                <v-row>
                    <v-col v-for="[key, value] in workspaces.read()" class="mt-2" cols="12" :key="key">
                        <v-card class="mx-auto" @click="workspaces.select(key)" v-cmd="() => cardMenu(key)">
                            <v-toolbar>
                                <v-toolbar-title>{{ value.project }} | {{ key }}</v-toolbar-title>
                                <v-spacer></v-spacer>
                                <v-btn v-if="key !== 'Default'" icon="mdi-close" @click.stop="workspaces.remove(key)"></v-btn>
                            </v-toolbar>
                        </v-card>
                    </v-col>
                </v-row>
            </v-container>
        </v-main>
    </v-card>
</template>
<script setup>
import ThemeToggleButton from "@/vuetify-themes/ThemeToggleButton.vue";

import AddWorkspaceDialog from "@/workspaces/AddWorkspaceDialog.vue";
import ProjectProblems from "@/workspaces/ProjectProblems.vue";
import { useRouter, useRoute } from "vue-router";
const router = useRouter();

import { useWorkspaceStore } from "@/workspaces/store.mjs";
const workspaces = useWorkspaceStore();
// Right-click menu of a workspace card, rendered by the global v-cmd directive (same item shape as the terminal tab menu).
const cardMenu = (key) => [
    { label: "Open", icon: "mdi-folder-open-outline", onClick: () => workspaces.select(key) },
    { label: "Open in new tab", icon: "mdi-open-in-new", onClick: () => window.open(`/workspace/${encodeURIComponent(key)}`, "_blank") },
];
</script>
<script>
export default {
    path: "/",
    name: "home",
    icon: "mdi-home",
    sort: 100,
};
</script>
