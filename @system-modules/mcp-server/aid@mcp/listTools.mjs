// @DOC List all available MCP tools
export const description = "List all registered MCP tools with their descriptions";
export const category = "mcp";
// Who may use this aid over MCP (@boilerplate-loaders/aid/include/permission.mjs).
export const permission = ["developer", "database-administration"];

export const inputSchema = {
    type: "object",
    properties: {
        module: {
            type: "string",
            description: "Filter by module name (optional)",
        },
    },
    required: [],
};

export default async function listTools($function) {
    const { module } = $function.parameters || {};
    return {
        output: async () => {

        const tools = [];

        for (const { module: moduleName, name: toolName, value: tool } of ß.ModuleManager.listSurface("aid")) {
            if (module && moduleName !== module) continue;
            tools.push({
                name: `${moduleName}.${toolName}`,
                module: moduleName,
                tool: toolName,
                description: tool.description || "No description",
                scope: tool.scope || [],
            });
        }

        return {
            count: tools.length,
            tools,
        };

        },
    };
}
