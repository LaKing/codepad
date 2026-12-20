// @DOC MCP tool to expand or collapse folders in the filetree
// Uses IPC to the codepad thread which broadcasts to connected browser clients

export const description = "Toggle a folder open/closed in the filetree, or explicitly expand/collapse it. Broadcasts the update to all connected clients.";
export const scope = ["client", "assistant"];
export const category = "system";

export const inputSchema = {
    type: "object",
    properties: {
        workspace: {
            type: "string",
            description: "Workspace name. Use getWorkspaces to discover available workspaces.",
        },
        folder: {
            type: "string",
            description: "Folder path relative to the workspace root (e.g. 'src', '@codepad-modules/pad')",
        },
        action: {
            type: "string",
            enum: ["toggle", "expand", "collapse"],
            description: "Action to perform. Default: toggle. Expand ensures folder is open, collapse ensures it is closed.",
        },
    },
    required: ["workspace", "folder"],
};

export default async function toggleFolder($function) {
    const { workspace, folder, action = "toggle" } = $function.parameters || {};
    if (!workspace || !folder) return { output: async () => ({ error: "workspace and folder are required" }) };

    return {
        output: async () => {
            // Fire IPC to codepad thread — it handles the toggle + broadcast
            ß.to("codepad").emit("mcp:workspace:toggle", { workspace, folder, action });
            return { ok: true, workspace, folder, action };
        },
    };
}
