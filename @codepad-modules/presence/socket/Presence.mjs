// @DOC Socket handler for presence - cursor updates, init, leave, and broadcasting

export default async function ({ _id, sid, lang }) {
    const Presence = this.store.Presence;
    const socket = ß.io.sockets.sockets.get(sid);
    const username = socket.data.username || socket.data.user || "anonymous";

    Presence.join(sid, username);

    // Debounced broadcast helpers
    const padTimers = new Map();
    const broadcastPadPresence = (padKey) => {
        if (!padKey) return;
        if (padTimers.has(padKey)) clearTimeout(padTimers.get(padKey));
        padTimers.set(padKey, setTimeout(() => {
            padTimers.delete(padKey);
            const users = Presence.getPadPresence(padKey);
            const sids = users.map((u) => u.sid);
            for (const targetSid of sids) {
                const targetSocket = ß.io.sockets.sockets.get(targetSid);
                if (targetSocket) targetSocket.emit("presence:Presence:padPresence", { pad: padKey, users });
            }
        }, 100));
    };

    let globalTimer = null;
    const broadcastGlobalPresence = () => {
        if (globalTimer) clearTimeout(globalTimer);
        globalTimer = setTimeout(() => {
            globalTimer = null;
            ß.io.emit("presence:Presence:globalPresence", {
                presence: Presence.getGlobalPresence(),
                files: Presence.getFilePresence(),
            });
        }, 300);
    };

    // Broadcast initial global presence to all
    broadcastGlobalPresence();

    // Cleanup on disconnect
    socket.on("disconnect", () => {
        const oldPad = Presence.disconnect(sid);
        // Cancel pending DEBOUNCED broadcasts (cursor churn) so no stray callback fires against a
        // torn-down socket...
        for (const timer of padTimers.values()) clearTimeout(timer);
        padTimers.clear();
        if (globalTimer) clearTimeout(globalTimer);
        globalTimer = null;
        // ...then emit the "user-left" state SYNCHRONOUSLY. Disconnect is terminal, so the old
        // debounced schedule was cancelled by the cleanup above before it could fire — leaving the
        // departed user as a ghost on every other client. The departed sid is already removed from
        // presenceMap by disconnect(sid), so these carry the correct post-departure list. (audit #020)
        if (oldPad) {
            const users = Presence.getPadPresence(oldPad);
            for (const u of users) {
                const targetSocket = ß.io.sockets.sockets.get(u.sid);
                if (targetSocket) targetSocket.emit("presence:Presence:padPresence", { pad: oldPad, users });
            }
        }
        ß.io.emit("presence:Presence:globalPresence", {
            presence: Presence.getGlobalPresence(),
            files: Presence.getFilePresence(),
        });
    });

    return {
        on: () => ({
            cursor: ({ pad, cursor }) => {
                const { oldPad, newPad } = Presence.updateCursor(sid, { pad, cursor });
                if (oldPad && oldPad !== newPad) broadcastPadPresence(oldPad);
                broadcastPadPresence(newPad);
                broadcastGlobalPresence();
            },
            init: () => {
                return {
                    presence: Presence.getGlobalPresence(),
                    files: Presence.getFilePresence(),
                    colors: Presence.getColors(),
                    sid,
                };
            },
            leave: () => {
                const oldPad = Presence.leavePad(sid);
                if (oldPad) broadcastPadPresence(oldPad);
                broadcastGlobalPresence();
                return {};
            },
        }),
    };
}
