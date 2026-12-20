<template>
    <v-dialog v-model="dialog">
        <template v-slot:activator="{ props }">
            <v-btn icon="mdi-plus" v-bind="props"></v-btn>
        </template>
        <v-card>
            <v-card-title>
                <span class="text-h5">Add Workspace</span>
            </v-card-title>
            <v-card-text>
                <v-container>
                    <v-row>
                        <v-col cols="12" sm="6" md="4">
                            <v-select v-model="form.project" :items="workspaces.projects()" label="Project" required></v-select>
                        </v-col>
                        <v-col cols="12" sm="6" md="4">
                            <v-text-field v-model="form.name" @keyup.enter="add()" label="Workspace Name" :error-messages="error" required autofocus></v-text-field>
                        </v-col>
                        <!--v-col cols="12" sm="6" md="4">
                            <v-select v-model="form.theme" :items="codepad.themes" label="Project" required></v-select>
                        </v-col-->
                    </v-row>
                    <ProjectProblems />
                </v-container>
            </v-card-text>
            <v-card-actions>
                <v-spacer></v-spacer>
                <v-btn :disabled="(form.name || '').length < 2 || !form.project" icon="mdi-plus" size="x-large" @click="add()"></v-btn>
            </v-card-actions>
        </v-card>
    </v-dialog>
</template>
<script setup>
import { ref, onMounted, reactive, computed, watch } from "vue";

import ProjectProblems from "@/workspaces/ProjectProblems.vue";
import { useWorkspaceStore } from "@/workspaces/store.mjs";
const workspaces = useWorkspaceStore();

const dialog = ref(false);

// Re-scan for *-project directories every time the dialog opens, so a project created since the
// page loaded is in the list without restarting codepad or reloading the browser.
watch(dialog, (open) => {
    if (open) workspaces.scanProjects();
});

const form = reactive({
    project: null,
    name: "",
    theme: "cobalt",
});

const error = ref("");

const add = async () => {
    if (!form.project) return;
    if (form.name.length < 1) return;
    error.value = "";
    const ack = await workspaces.add(form);
    if (!ack?.ok) {
        // Keep the dialog open and say why — it used to close regardless of the outcome.
        error.value = ack?.err || "Could not create workspace";
        return;
    }
    dialog.value = false;
    form.name = "";
};
</script>
