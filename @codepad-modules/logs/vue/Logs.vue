<template>
    <v-card flat tile class="logs-card">
        <v-card ref="logscontainer" class="logs-content scroll" fluid color="backdrop">
            <pre id="mostlogs" v-html="loghtml"></pre>
        </v-card>
    </v-card>
</template>

<script setup>
import { ref, onMounted, onUnmounted, computed, watch } from "vue";

import { useWorkspaceStore } from "@/workspaces/store.mjs";
const workspaces = useWorkspaceStore();

import { useLogsStore } from "@/logs/store.mjs";
const logsStore = useLogsStore();

const props = defineProps({
    workspace: Object, // of functions
});

const workspace = props.workspace;
const logscontainer = ref(null);

logsStore.init(workspace.project());
const loghtml = computed(() => logsStore.read(workspace.project()));

let scrollToBottom = () => {};

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

const isUserScrolling = ref(false);
const isCursorInsideContainer = ref(false); // New variable to track cursor position

const onScroll = () => {
    const element = logscontainer.value?.$el;
    if (!element) return;
    const maxScrollTop = element.scrollHeight - element.clientHeight;
    if (element.scrollTop >= maxScrollTop - 20) {
        isUserScrolling.value = false;
    } else {
        isUserScrolling.value = true;
    }
};

const onMouseEnter = () => {
    isCursorInsideContainer.value = true;
};

const onMouseLeave = async () => {
    isCursorInsideContainer.value = false;
    await new Promise((resolve) => setTimeout(resolve, 5000));
    if (isCursorInsideContainer.value) return;
    const element = logscontainer.value?.$el;
    if (isUserScrolling.value && element) {
        isUserScrolling.value = false;
        element.scrollTop = element.scrollHeight;
    }
};

onMounted(() => {
    const element = logscontainer.value.$el;

    element.addEventListener("scroll", onScroll);
    element.addEventListener("mouseenter", onMouseEnter);
    element.addEventListener("mouseleave", onMouseLeave);

    scrollToBottom = async () => {
        if (isUserScrolling.value && isCursorInsideContainer.value) return;
        await sleep(30);
        element.scrollTop = element.scrollHeight;
        await sleep(30);
    };
    watch(loghtml, scrollToBottom);
});

onUnmounted(() => {
    const element = logscontainer.value?.$el;
    if (!element) return;
    element.removeEventListener("scroll", onScroll);
    element.removeEventListener("mouseenter", onMouseEnter);
    element.removeEventListener("mouseleave", onMouseLeave);
});


</script>

<style scoped>
.logs-card {
    height: 100%;
    display: flex;
    flex-direction: column;
    overflow: hidden;
}
.logs-content {
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: 10px;
}
.noselect {
    -webkit-touch-callout: none; /* iOS Safari */
    -webkit-user-select: none; /* Safari */
    -khtml-user-select: none; /* Konqueror HTML */
    -moz-user-select: none; /* Old versions of Firefox */
    -ms-user-select: none; /* Internet Explorer/Edge */
    user-select: none; /* Non-prefixed version */
}
</style>
