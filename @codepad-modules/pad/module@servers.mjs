// @DOC Module definition for pad - exposes Files, Workspaces, Projects stores and prettier for collaborative editing
export default async function () {
    const Workspaces = this.impose(this.ingress(ß.module.workspaces).store.Workspaces);

    // IPC handlers for MCP thread to trigger workspace actions with proper socket.io broadcast
    if (ß.THREAD === "codepad") {
        ß.on("mcp:workspace:open", ({ workspace, file, line }) => {
            const Ws = Workspaces.at(workspace);
            if (!Ws.root()) return;
            Ws.open(file, line || null);
            ß.io.emit("workspaces:store:update", { workspace: { [workspace]: Ws.read() } });
        });

        ß.on("mcp:workspace:toggle", ({ workspace, folder, action }) => {
            const Ws = Workspaces.at(workspace);
            if (!Ws.root()) return;
            if (action === "expand") {
                if (!Ws.read().subdirs?.has?.(folder)) Ws.toggle(folder);
            } else if (action === "collapse") {
                if (Ws.read().subdirs?.has?.(folder)) Ws.toggle(folder);
            } else {
                Ws.toggle(folder);
            }
            ß.io.emit("workspaces:store:update", { workspace: { [workspace]: Ws.read() } });
        });

        ß.on("mcp:presence:cursor", ({ file, head, anchor }) => {
            if (ß.io) ß.io.emit("presence:Presence:assistantCursor", { file, head, anchor });
        });

        // Read-side request/response for the MCP thread's aid tools. Cross-module reads run here
        // (codepad thread, pad context) via this.ingress — the dependency edge is recorded — and
        // the structured result is sent back over the IPC bus. Replaces the context-less
        // queryThread eval that previously reached peer stores through getModuleContext.
        const Presence = this.ingress(ß.module.presence).store.Presence;
        const Pads = this.store.Pads;
        ß.on("pad:request", ({ id, from, kind, payload = {} }) => {
            let result = null;
            let error = null;
            try {
                if (kind === "workspaces") {
                    result = Workspaces.list().map((name) => {
                        const ws = Workspaces.at(name);
                        return { name, project: ws.project(), root: ws.root(), pad: ws.read().pad, ephemeral: ws.ephemeral() };
                    });
                } else if (kind === "workspaceRoot") {
                    result = Workspaces.at(payload.workspace).root() || null;
                } else if (kind === "padContent") {
                    result = Pads.queryPad(payload.file) || null;
                } else if (kind === "padDoc") {
                    const e = Pads.queryPad(payload.file);
                    result = e ? { doc: e.doc } : null;
                } else if (kind === "openPads") {
                    result = { presence: Presence.getFilePresence(), pads: Pads.listPads() };
                } else {
                    error = "Unknown pad:request kind: " + kind;
                }
            } catch (e) {
                error = String(e?.message || e);
            }
            ß.to(from).emit("pad:reply", { id, result, error });
        });
    }

    return {
        Files: this.impose(this.ingress(ß.module.files).store.Files),
        prettier: this.impose(this.ingress(ß.module.formatter).run.prettier),
        Workspaces,
        Projects: this.impose(this.ingress(ß.module.projects).store.Projects),
    };
}
