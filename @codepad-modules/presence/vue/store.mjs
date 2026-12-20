// @DOC Pinia store for presence - tracks online collaborators, file presence, and follow-click navigation
import { defineStore } from "pinia";
import { ref, computed } from "vue";

import { Socket } from "@/socketio-client/Client.mjs";
const { $socket, socketState } = Socket({ module: "presence", source: "Presence" });

const COLORS = ["#E06C75", "#61AFEF", "#98C379", "#E5C07B", "#C678DD", "#56B6C2", "#D19A66", "#BE5046", "#7EC8E3", "#A8D08D"];

export const usePresenceStore = defineStore("presence-store", () => {
    const presence = ref([]);
    const files = ref({});
    const followTarget = ref(null);

    // Listen for global presence broadcasts
    $socket.on("globalPresence", (data) => {
        presence.value = data.presence || [];
        files.value = data.files || {};
    });

    // Request initial state
    $socket.emit("init", {}, (data) => {
        if (data.presence) presence.value = data.presence;
        if (data.files) files.value = data.files;
    });

    const collaborators = computed(() => {
        return presence.value.filter((u) => u.sid !== socketState.sid);
    });

    function filePresence(absolutePath) {
        return files.value[absolutePath] || [];
    }

    function color(colorIndex) {
        return COLORS[colorIndex % COLORS.length];
    }

    function follow(sid) {
        const user = presence.value.find((u) => u.sid === sid);
        if (user && user.pad) {
            followTarget.value = { pad: user.pad, cursor: user.cursor };
        }
    }

    function clearFollowTarget() {
        followTarget.value = null;
    }

    return { presence, files, followTarget, collaborators, filePresence, color, follow, clearFollowTarget };
});
