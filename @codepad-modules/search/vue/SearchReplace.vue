<template>
    <v-text-field
        v-model="search"
        density="compact"
        variant="solo"
        label="Search"
        append-inner-icon="mdi-magnify"
        single-line
        hide-details
        @click:append-inner=""
        @keydown.enter="search_handler()"
    ></v-text-field>
    <v-btn icon="mdi-magnify" @click="search_handler()" :disabled="search.length < 3"></v-btn>
    <v-text-field
        v-model="replace"
        density="compact"
        variant="solo"
        label="Replace"
        append-inner-icon="mdi-magnify"
        single-line
        hide-details
        @click:append-inner=""
        @keydown.enter="search_handler()"
    ></v-text-field>
    <v-dialog v-model="dialog" scrollable fullscreen :scrim="false" transition="dialog-bottom-transition">
        <v-card class="search-card">
            <v-toolbar color="primary">
                <v-toolbar-title>Search results for: "{{ search }}" | replace "{{ replace }}"</v-toolbar-title>
                <v-spacer></v-spacer>
                <v-toolbar-items>
                    <v-btn icon dark @click="dialog = false">
                        <v-icon>mdi-close</v-icon>
                    </v-btn>
                </v-toolbar-items>
            </v-toolbar>
            <v-card-text>
                <div v-if="data.failures.length > 0">
                    <v-sheet class="py-2 px-10">
                        <div v-for="line in data.failures" class="text-h8">
                            <pre>{{ line }}</pre>
                        </div>
                    </v-sheet>
                </div>
                <div v-if="data.filenames.length > 0">
                    <v-sheet class="py-2 px-10">
                        <div v-for="file in data.filenames" class="text-h8" @click="open(file)" @contextmenu="open(file, 0, true)">
                            <pre>{{ file }}</pre>
                        </div>
                    </v-sheet>
                </div>
                <v-sheet v-if="Object.keys(data.splitted).length > 0" class="py-2 px-10">
                    <v-list lines="two" v-for="(entries, file) in data.splitted" :key="file">
                        <v-list-item class="text-h6" @click="open(file, 0)" @contextmenu="open(file, 0, true)">
                            <pre>{{ file }}</pre>
                            <template v-if="replace.length > 0 && entries.replaced !== true" v-slot:append>
                                <v-btn icon v-if="replace" @click.stop="replace_handler(file, entries)">
                                    <v-icon>mdi-file-replace</v-icon>
                                </v-btn>
                            </template>
                        </v-list-item>

                        <div :key="lineNumber" v-for="(textline, lineNumber) in entries.lines" class="py-2 px-8">
                            <v-list-item active-color="primary" variant="tonal" @click="open(file, lineNumber)" @contextmenu="open(file, lineNumber, true)">
                                <pre>{{ textline }}</pre>
                                <template v-slot:append> Line {{ lineNumber }} </template>
                            </v-list-item>
                        </div>
                    </v-list>
                </v-sheet>
            </v-card-text>
        </v-card>
    </v-dialog>
</template>

<script setup>
import { ref, toRefs, reactive, onMounted } from "vue";

import { Socket } from "@/socketio-client/Client.mjs";
const { $socket } = Socket({ module: "#!ß module #!", source: "#!ß source #!" });

const props = defineProps({
    workspace: Object, // of functions
});

const search = ref("");
const replace = ref("");
const dialog = ref(false);
const data = reactive({
    filenames: [],
    failures: ["Searching ..."],
    splitted: {}
});
  
function splitter(arr = []) {
    const result = {};
    arr.forEach((e) => {
        const a = e.split(":");
        const file = a.shift();
        const line = parseInt(a.shift(), 10); // Convert line to a number for sorting
        const term = a.join(":");
        if (!result[file]) result[file] = { lines: {}};
        result[file].lines[line] = term;
    });
    return result;
}
  
function search_handler() {
    if (search.value.length < 3) return;
    dialog.value = true;
    // Send the workspace NAME, not a filesystem path — the server resolves the root itself.
    // (audit 2026-07-02 #008)
    $socket.emit("search", { workspace: props.workspace.name(), search: search.value, replace: replace.value }, ({ filenames, contents, failures }) => {
        data.filenames = filenames || [];
        data.failures = failures || [];
        data.splitted = splitter(contents);
    });
}

function open(file, linenumber, tab) {
    const workspace = props.workspace.name();
    const n = Number(linenumber);
    if (tab) {
        //const url = props.workspace.root() + '/' + file + '?line=' + n;
        $socket.emit("altopen", { workspace, file, line: n }, ({ url }) => {
            window.open(url);
        });
        return;
    }
    $socket.emit("open", { workspace, file, line: n }, () => {
        dialog.value = false;
    });
}

function replace_handler(file, entries) {
    // Send the workspace NAME, not a filesystem path — the server resolves the root. (audit #008/#014)
    $socket.emit("replace", { workspace: props.workspace.name(), search: search.value, replace: replace.value, file }, ({ err }) => {
        if (err) return alert(err);
        entries.replaced = true;
    });
}
  
</script>
<style scoped>
.ms {
    font-family: monospace;
}
</style>
