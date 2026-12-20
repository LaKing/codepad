// @DOC Pinia store for logs - syncs with server via socket, provides init() and read() for project logs
import { defineStore } from "pinia";
import { reactive, ref } from "vue";

import { Socket } from "@/socketio-client/Client.mjs";
const { $socket } = Socket({ module: "#!ß module #!", source: "#!ß source #!" });

export const useLogsStore = defineStore("logs-store", () => {
    const LogsMap = reactive(new Map());
    const activity = ref(0);

    function update(o) {
        for (const project of Object.keys(o)) LogsMap.set(project, o[project]);
        activity.value++;
    }

    $socket.on("update", update);

    function read(project) {
        return LogsMap.get(project);
    }

    function init(project) {
        $socket.emit("init", { project }, update);
    }

    return { init, read, activity };
});
