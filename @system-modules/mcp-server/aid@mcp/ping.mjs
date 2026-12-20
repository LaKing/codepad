// @DOC Simple ping tool to test MCP connectivity
export const description = "Test MCP connectivity - returns pong with timestamp";
export const category = "mcp";
// Who may use this aid over MCP (@boilerplate-loaders/aid/include/permission.mjs).
export const permission = "authenticated";

export const inputSchema = {
    type: "object",
    properties: {
        message: {
            type: "string",
            description: "Optional message to echo back",
        },
    },
    required: [],
};

export default async function ping($function) {
    const { message } = $function.parameters || {};
    return {
        output: async () => {

        return {
            status: "pong",
            timestamp: new Date().toISOString(),
            server: ß.THREAD,
            message: message || null,
        };

        },
    };
}
