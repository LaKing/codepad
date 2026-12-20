// @DOC Socket hook for ephemeral workspace cleanup - removes workspace 6min after last user disconnects
// Uses a single timer per workspace; reconnections cancel the pending cleanup
const cleanupTimers = new Map();

export default async function ({ socket, sid }) {
    socket.on("disconnect", async (reason) => {
        const workspace = socket.data.workspace;
        const Workspace = this.store.Workspaces.at(workspace);
        if (!Workspace) return;
        if (!Workspace.ephemeral()) return;
        this.log(workspace, `ephemeral - Socket disconnected due to: ${reason}`);

        // Cancel any existing timer for this workspace and start a new one
        if (cleanupTimers.has(workspace)) clearTimeout(cleanupTimers.get(workspace));

        cleanupTimers.set(workspace, setTimeout(async () => {
            cleanupTimers.delete(workspace);
            // Re-check: workspace may have been removed already, or users may have reconnected
            const Workspace = this.store.Workspaces.at(workspace);
            if (!Workspace) return;
            const sockets = await ß.io.fetchSockets();
            for (const s of sockets) if (s.data.workspace === workspace) return;
            this.store.Workspaces.remove(workspace);
            ß.io.emit("workspaces:store:update", { workspaces: this.store.Workspaces.read() });
        }, 360 * 1000));
    });
}
