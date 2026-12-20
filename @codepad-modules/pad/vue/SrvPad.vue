<template>
    <div class="srv-pad-container">
        <Pad v-if="pad" :pad="pad" :line="line" :key="pad" />
    </div>
</template>

<script setup>
import { ref, onMounted, watch } from "vue";

import Pad from "@/pad/Pad.vue";

import { useRoute } from "vue-router";
const route = useRoute();

const pad = ref(["/srv", ...(route.params.any || [])].join("/")); // Capture the file path from params
const line = ref(Number(route.query.line) || 0); // Capture the line number from query or default to 0

onMounted(async () => {
    // Handle initial route when the component is mounted
    if (route.fullPath.startsWith("/srv/")) {
        pad.value = ["/srv", ...(route.params.any || [])].join("/");
        line.value = Number(route.query.line) || 0;
    }
});

// Watch for route changes and update line number reactively
watch(
    () => route.query.line,
    (newLine) => {
        const fileline = Number(newLine);
        if (!isNaN(fileline)) {
            line.value = fileline;
        }
    },
);
</script>

<style scoped>
.srv-pad-container {
    height: 100vh;
}
</style>

<script>
export default {
    path: "/srv/:any(.*)*",
    query: ["line"],
};
</script>
