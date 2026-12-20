<template>
    <v-btn @click="open()">
        <v-icon>mdi-git</v-icon>
    </v-btn>
    <v-dialog v-model="dialog" max-width="1000px">
        <v-card>
            <v-card-title>{{ pad }}</v-card-title>
            <v-card-text>
                <v-list>
                    <v-list-item v-for="version in fileHistory" :key="version.hash" @click="showDiff(version.hash)">
                        <v-list-item-title>{{ version.message }}</v-list-item-title>
                        <v-list-item-subtitle>{{ version.author }} - {{ version.date }}</v-list-item-subtitle>
                    </v-list-item>
                </v-list>
            </v-card-text>
        </v-card>
    </v-dialog>
    <v-dialog fullscreen v-model="diffDialog">
        <v-card>
            <v-toolbar color="primary">
                <v-btn @click="restore()"><v-icon>mdi-restore</v-icon></v-btn>
                <v-switch v-model="showRemoved" hide-details inset></v-switch>
                <v-toolbar-title>
                    {{ diffHash }}
                </v-toolbar-title>
                <v-btn @click="close()"><v-icon>mdi-close</v-icon></v-btn>
            </v-toolbar>
            <v-card-text>
                <pre style="line-height: 1.2"><code v-for="part in filteredDiffContent" :class="{ added: part.added, removed: part.removed }">{{ part.value }}</code></pre>
            </v-card-text>
        </v-card>
    </v-dialog>
</template>

<script setup>
import { ref, onMounted, computed } from "vue";
import { Socket } from "@/socketio-client/Client.mjs";
const { $socket } = Socket({ module: "#!ß module #!", source: "#!ß source #!" });
  
const props = defineProps({
    pad: String,
});

const dialog = ref(false);
const diffDialog = ref(false);
const fileHistory = ref([]);
const diffContent = ref([]);
const diffHash = ref("");
const showRemoved = ref(true);

const showDiff = async (hash) => {
    $socket.emit("diff", { pad: props.pad, hash }, ({ difference }) => {
        diffContent.value = difference;
        diffDialog.value = true;
        diffHash.value = hash;
    });
};

onMounted(async () => {});

const open = () => {
    $socket.emit("history", { pad: props.pad }, ({ history }) => {
        fileHistory.value = history;
        dialog.value = true;
    });
};

const close = () => (diffDialog.value = false);
const restore = () => {
    $socket.emit("restore", { pad: props.pad, hash: diffHash.value }, () => {
        dialog.value = false;
        diffDialog.value = false;
    });
};

const filteredDiffContent = computed(() => {
    if (showRemoved.value) {
        return diffContent.value;
    } else {
        return diffContent.value.filter((part) => !part.removed);
    }
});

defineExpose({ open });
</script>

<style scoped>
.added {
    background-color: black;
    color: green;
}
.removed {
    background-color: black;
    color: red;
}
</style>
