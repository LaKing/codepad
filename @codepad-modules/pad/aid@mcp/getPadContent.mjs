// @DOC MCP tool to read the current in-memory content of an open pad
import askThread from "../fun/askThread.mjs";

export const description = "Get the current in-memory content of a collaborative editing pad (may differ from disk if edits are buffered)";
export const scope = ["client", "assistant"];
export const category = "system";

export const inputSchema = {
    type: "object",
    properties: {
        file: {
            type: "string",
            description: "Absolute file path of the pad to read",
        },
    },
    required: ["file"],
};

export default async function getPadContent($function) {
    const { file } = $function.parameters || {};
    if (!file) return { output: async () => ({ error: "file parameter is required" }) };

    return {
        output: async () => {
            const result = await askThread("padContent", { file });

            if (!result) return { error: "Pad not currently open in any editor" };
            return result;
        },
    };
}
