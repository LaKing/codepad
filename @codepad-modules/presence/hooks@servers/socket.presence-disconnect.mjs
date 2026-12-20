// @DOC Socket hook for presence cleanup on disconnect - ensures presence state is cleaned up
export default async function ({ socket, sid }) {
    socket.on("disconnect", () => {
        this.store.Presence.disconnect(sid);
    });
}
