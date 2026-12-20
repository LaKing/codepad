// @DOC MCP tool to query all open workspaces and their current state
import askThread from "../fun/askThread.mjs";

export const description = "Get all open workspaces with their current project, open file, and root directory";
export const scope = ["client", "assistant"];
export const category = "system";

export const inputSchema = {
    type: "object",
    properties: {},
    required: [],
};

export default async function getWorkspaces($function) {
    return {
        output: async () => {
            const result = await askThread("workspaces");

            if (!result || !Array.isArray(result)) return { workspaces: [] };
            return { workspaces: result };
        },
    };
}
