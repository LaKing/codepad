<template>
    <div class="text-center">
        <v-btn @click="open()">
            <v-icon v-if="workspace.selection() && workspace.selection().file">mdi-file-outline</v-icon>
            <v-icon v-if="workspace.selection() && workspace.selection().folder">mdi-folder-outline</v-icon>
            <v-icon v-if="!workspace.selection()">mdi-plus</v-icon>
        </v-btn>
        <v-dialog v-model="dialog">
            <v-card>
                <v-toolbar color="primary">
                    <v-toolbar-title> {{ workspace.root() }}/{{ workspace.selection() ? Object.values(workspace.selection())[0] : "Add" }} </v-toolbar-title>
                    <v-btn @click="close()"><v-icon>mdi-close</v-icon></v-btn>
                </v-toolbar>
                <v-card-text>
                    <v-text-field v-model="entry"></v-text-field>
                </v-card-text>
                <v-card-actions class="justify-end">
                    <v-btn variant="text" @click="click('newFile')" :disabled="workspace.selection() && isCurrentSelection(entry)">New File</v-btn>
                    <v-btn variant="text" @click="click('newDir')" :disabled="workspace.selection() && isCurrentSelection(entry)">New Dir</v-btn>
                    <v-spacer />
                    <v-btn variant="text" @click="paste()">Paste</v-btn>
                    <v-btn variant="text" @click="triggerFileUpload()" :loading="uploading" :disabled="uploading">Upload</v-btn>
                    <!--v-btn variant="text" @click="triggerFolderUpload()">Upload-folder</v-btn-->

                    <v-btn variant="text" @click="click('download')" :disabled="!workspace.selection() || !isCurrentSelection(entry)">Download</v-btn>
                    <v-spacer />
                    <v-btn variant="text" @click="click('copy')" :disabled="!workspace.selection() || isCurrentSelection(entry)">Copy</v-btn>
                    <v-btn variant="text" @click="click('rename')" :disabled="!workspace.selection() || isCurrentSelection(entry)">Rename/Move</v-btn>
                    <v-btn variant="text" @click="click('remove')" :disabled="!workspace.selection()">Remove</v-btn>
                </v-card-actions>
            </v-card>
        </v-dialog>
        <v-dialog v-model="alerting">
            <v-alert @click="alerting = false" density="compact" title="Error" :text="alertMessage" type="error"></v-alert>
        </v-dialog>
        <input type="file" ref="fileInput" @change="(e) => handleUpload(e, false)" style="display: none" />
        <input type="file" ref="folderInput" @change="(e) => handleUpload(e, true)" style="display: none" webkitdirectory multiple />
    </div>
</template>
<script setup>
import { Socket } from "@/socketio-client/Client.mjs";
const { $socket } = Socket({ module: "#!ß module #!", source: "#!ß source #!" });
  
const props = defineProps({
    pad: String,
    workspace: Object, // with functions
});

import { ref } from "vue";

const dialog = ref(false);
const entry = ref(props.workspace.root() + "/");
const alerting = ref(false);
const alertMessage = ref("");
const alertType = ref("error");
const uploading = ref(false);

function isCurrentSelection(entry) {
    return props.workspace.root() + "/" + (Object.values(props.workspace.selection())[0] || "") === entry;
}

function open() {
    const workspace = props.workspace;
    dialog.value = true;
    if (workspace.selection()) entry.value = workspace.root() + "/" + Object.values(workspace.selection())[0];
}

const close = () => {
    dialog.value = false;
};

function showAlert(message, type = "error") {
    alertMessage.value = message;
    alertType.value = type;
    alerting.value = true;
    setTimeout(() => {
        alerting.value = false;
    }, 3000); // Hide alert after 3 seconds
}

function click(action, a = { entry: entry.value, workspace: props.workspace.name() }) {
    $socket.emit( action, a, ({ err, downloadUrl } = {}) => {
        if (err) return showAlert(err);
        if (downloadUrl) {
            const link = document.createElement("a");
            link.href = downloadUrl;
            link.download = entry.value.split("/").pop();
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
        }
        dialog.value = false;
    });
}

function paste() {
    navigator.clipboard
        .readText()
        .then((clipboardContent) => {
            click("paste", { entry: entry.value, workspace: props.workspace.name(), clipboardContent });
        })
        .catch((err) => {
            showAlert("Failed to read clipboard: " + err.message);
        });
}
  
const fileInput = ref(null);
const folderInput = ref(null);

function triggerFileUpload() {
    fileInput.value.click();
}
function triggerFolderUpload() {
    folderInput.value.click();
}
async function handleUpload(event, isFolder) {

    const files = event.target.files;
    if (files.length === 0) return;

    const formData = new FormData();

    const Workspace = props.workspace;
    let destination = entry.value;

    formData.append("workspace", Workspace.name());
    formData.append("destination", destination);
    // FormData turns a boolean into "false"/"true"; send it explicitly, the server only accepts "true" as folder.
    formData.append("isFolder", isFolder ? "true" : "false");

    for (let i = 0; i < files.length; i++) {
        const file = files[i];
        let filePath;
        if (isFolder) {
            // For folder uploads, maintain the directory structure
            filePath = file.webkitRelativePath;
        } else {
            // For single file uploads, use the file name
            filePath = file.name;
        }
        formData.append("files", file, filePath);
    }

    uploading.value = true;
    try {
        const response = await fetch("/upload", {
            method: "POST",
            body: formData,
        });

        // Read the body whatever the status: the server explains a refusal in { success: false, error }.
        const text = await response.text();
        let result = null;
        try {
            result = JSON.parse(text);
        } catch {
            result = null;
        }

        if (response.ok && result?.success === true) {
            dialog.value = false;
            // TODO use $socket
            //socket.emit("workspaces:store:update", { workspace: Workspace.name() });
            return;
        }
        const errorMessage = result?.error || `HTTP ${response.status} ${response.statusText}`.trim();
        showAlert("Upload failed: " + errorMessage, "error");
    } catch (error) {
        showAlert("Upload failed: " + error.message, "error");
    } finally {
        uploading.value = false;
        // Let the same file be picked again after a failure (an unchanged value fires no change event).
        event.target.value = "";
    }
}
</script>
