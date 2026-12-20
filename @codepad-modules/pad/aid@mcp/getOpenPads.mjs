// @DOC MCP tool to query which pads are open and who is viewing them
import askThread from "../fun/askThread.mjs";

export const description = "Get all currently open pads and which users are viewing them, with cursor positions";
export const scope = ["client", "assistant"];
export const category = "system";

export const inputSchema = {
    type: "object",
    properties: {
        file: {
            type: "string",
            description: "Optional substring filter for file paths",
        },
    },
    required: [],
};

export default async function getOpenPads($function) {
    const { file } = $function.parameters || {};
    return {
        output: async () => {
            const result = await askThread("openPads");

            if (!result || typeof result !== "object") return { files: {}, pads: {} };

            let { presence = {}, pads = {} } = result;

            // Apply optional file filter
            if (file) {
                const fp = {};
                for (const [pad, users] of Object.entries(presence)) {
                    if (pad.includes(file)) fp[pad] = users;
                }
                presence = fp;
                const fpa = {};
                for (const [pad, info] of Object.entries(pads)) {
                    if (pad.includes(file)) fpa[pad] = info;
                }
                pads = fpa;
            }

            return { presence, pads };
        },
    };
}
