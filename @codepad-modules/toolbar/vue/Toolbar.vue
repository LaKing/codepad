<template>
    <v-app-bar color="primary" density="compact" style="height: 50px">
        <template v-slot:prepend>
            <v-btn icon="mdi-home" @click="router.push({ path: '/' })" v-cmd="homeMenu"></v-btn>
            <!-- The v-cmd wrapper is a SPAN, not the button: `:disabled` is set for the whole run of
                 a script and Vuetify's .v-btn--disabled carries pointer-events:none, so during that
                 window the contextmenu event never targets the button and the plugin's upward
                 parentElement walk would miss the registration and fall back to "Refresh". -->
            <span v-for="(tool, key) in tools" :key="key" class="starter" v-cmd="() => starterMenu(key)">
                <v-btn
                    :icon="tool.icon"
                    @click="click(key)"
                    :style="{ backgroundColor: tool.clicked ? 'var(--v-theme-secondary)' : '' }"
                    :class="{ 'clicked-btn': tool.clicked }"
                    :disabled="tool.clicked"
                ></v-btn>
            </span>
        </template>
        
        <v-app-bar-title>{{ Workspace.name() }}</v-app-bar-title>
        <v-spacer />
        <v-spacer />
        <SearchReplace :workspace />
        <template v-slot:append> </template>
        <v-dialog fullscreen v-model="dialog">
            <v-card>
                <v-btn icon density="compact" class="dialog-close-x" @click="dialog = false"><v-icon>mdi-close</v-icon></v-btn>
                <v-toolbar color="primary">
                    <v-toolbar-title>
                        {{ message }}
                    </v-toolbar-title>
                </v-toolbar>
                <v-card-text>
                    <pre class="log-output" v-html="output"></pre>
                </v-card-text>
                <v-card-actions>
                    <v-spacer />
                    <v-btn @click="dialog = false">Close</v-btn>
                </v-card-actions>
            </v-card>
        </v-dialog>
    </v-app-bar>
</template>

<script setup>

import SearchReplace from "@/search/SearchReplace.vue";
import { ref, toRefs, toRaw, reactive } from "vue";

import { Socket } from "@/socketio-client/Client.mjs";
const { $socket } = Socket({ module: "#!ß module #!", source: "#!ß source #!" });

import { useWorkspaceStore } from "@/workspaces/store.mjs";
const workspaces = useWorkspaceStore();

const props = defineProps({
    workspace: Object, // of functions
    pad: String,
});

const Workspace = props.workspace;
const tools = reactive(Object.fromEntries(Object.entries(toRaw(Workspace.tree())).filter(([key, value]) => value.shell === true && value.icon)));

// Identification-only rows for a starter's right-click menu. No onClick: naming the script is the
// whole feature, and the renderer both tolerates a missing handler and closes the menu anyway.
//
// Read the LIVE tree, not `tools`: `tools` is a toRaw snapshot taken once above and never refreshed,
// so a menu built from it would be frozen at page load. v-cmd evaluates its function on right-click,
// so a plain imperative read here already observes the latest `workspaces:store:update` broadcast —
// no computed, no watcher. `tree()` returns {} for an unknown workspace rather than throwing, and the
// live → snapshot → {} chain keeps the filename row alive before the first tree sync.
const starterMenu = (key) => {
    const entry = Workspace.tree()?.[key] || tools[key] || {};
    const icon = typeof entry.icon === "string" && entry.icon ? entry.icon : "mdi-script-text-outline";
    const items = [{ label: key.split("/").pop(), icon }];
    // Value-shaped, not type-shaped: the header parser coerces the exact tokens "true"/"false" to
    // booleans, so `# CODEPAD cmd: true` is a declared text that must still be shown. An absent key
    // and an empty/whitespace value all fall through to the filename-only menu — never a blank row.
    // (A value-less header line rarely REACHES here as "": the parser's `\s*` crosses newlines and
    // takes the next non-blank line as the value — see the files module's pitfalls.)
    const raw = entry.cmd;
    const cmd = typeof raw === "string" ? raw.trim() : typeof raw === "boolean" ? String(raw) : "";
    if (cmd) items.push({ label: cmd, icon: "mdi-information-outline" });
    return items;
};

const { pad } = toRefs(props);

const dialog = ref(false);
const output = ref("");
const message = ref("");

const click = (action) => {
    tools[action].clicked = true;
    $socket.emit("click", { action }, (result) => {
        if (result) {
            output.value = result.output;
            message.value = result.message;
            if (tools[action].popup === true || tools[action].popup === undefined) dialog.value = true;
            tools[action].clicked = false;
        }
    });
};

import { useRouter } from "vue-router";
const router = useRouter();
/* global window */
const homeMenu = [
    { label: "Open in new tab", icon: "mdi-open-in-new", onClick: () => window.open(router.resolve({ path: "/" }).href, "_blank", "noopener,noreferrer") },
];
</script>
<style scoped>
/* Box for the v-cmd registration to be found on. inline-flex so the wrapper adds no layout of its
   own — it is exactly as wide and tall as the button it holds, in both the enabled and the disabled
   state. */
.starter {
    display: inline-flex;
    align-items: center;
}
.clicked-btn {
    transition: background-color 0.3s ease;
}
.dialog-close-x {
    position: fixed;
    top: 4px;
    right: 4px;
    z-index: 10;
}
</style>
