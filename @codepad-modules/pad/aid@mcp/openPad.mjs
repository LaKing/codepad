// @DOC MCP tool to open a file in the user's codepad editor at an optional line number
// Uses IPC to the codepad thread which broadcasts to connected browser clients
import askThread from "../fun/askThread.mjs";

export const description = "Open a file in the codepad editor, optionally at a specific line number. Broadcasts the update to all connected clients.";
export const scope = ["client", "assistant"];
export const category = "system";

export const inputSchema = {
    type: "object",
    properties: {
        workspace: {
            type: "string",
            description: "Workspace name to open the file in. Use getWorkspaces to discover available workspaces.",
        },
        file: {
            type: "string",
            description: "File path relative to the workspace root (e.g. 'src/App.vue', '@codepad-modules/pad/socket/Pad.mjs')",
        },
        line: {
            type: "number",
            description: "Optional line number to scroll to (1-based)",
        },
    },
    required: ["workspace", "file"],
};

export default async function openPad($function) {
    const { workspace, file, line } = $function.parameters || {};
    if (!workspace || !file) return { output: async () => ({ error: "workspace and file are required" }) };

    return {
        output: async () => {
            // Verify workspace exists (read-only) via the codepad thread's pad:request handler
            const root = await askThread("workspaceRoot", { workspace });
            if (!root) return { error: "Workspace not found: " + workspace };

            // Fire IPC to codepad thread — it handles the open + broadcast to browser clients
            ß.to("codepad").emit("mcp:workspace:open", { workspace, file, line: line || null });

            return { ok: true, workspace, file, line: line || null };
        },
    };
}
