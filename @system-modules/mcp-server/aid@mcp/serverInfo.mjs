// @DOC Get MCP server information
export const description = "Get information about the MCP server and its configuration";
export const category = "mcp";
// Who may use this aid over MCP (@boilerplate-loaders/aid/include/permission.mjs).
export const permission = ["developer", "database-administration"];

export const inputSchema = {
    type: "object",
    properties: {},
    required: [],
};

export default async function serverInfo($function) {
    return {
        output: async () => {

        const surface = ß.ModuleManager.listSurface("aid");
        const toolCount = surface.length;

        const modules = [...new Set(surface.map((a) => a.module))];

        return {
            name: ß.NAME || "boilerplate",
            version: ß.BUILD_VERSION || "unknown",
            thread: ß.THREAD,
            hostname: ß.HOSTNAME,
            tools: {
                count: toolCount,
                modules,
            },
            timestamp: new Date().toISOString(),
        };

        },
    };
}
