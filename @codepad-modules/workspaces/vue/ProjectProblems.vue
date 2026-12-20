<template>
    <div v-if="!workspaces.autoDiscovery() || workspaces.problems().length" class="my-2">
        <v-alert v-if="!workspaces.autoDiscovery()" type="info" density="compact" variant="tonal" class="mb-1">
            Auto-discovery is off: projects come from the PROJECTS configuration, so new *-project folders are not picked up.
        </v-alert>
        <v-alert v-for="p in workspaces.problems()" :key="p.project" :type="p.state === 'activating' ? 'info' : 'warning'" density="compact" variant="tonal" class="mb-1">
            <strong>{{ p.project }}</strong> is not available ({{ p.state }}): {{ p.reason }}
        </v-alert>
    </div>
</template>
<script setup>
// *-project folders that exist on disk but are not offered, with the server's reason — so a folder
// that discovery refused or failed to activate is explained here instead of silently missing.
import { useWorkspaceStore } from "@/workspaces/store.mjs";
const workspaces = useWorkspaceStore();
</script>
