// @DOC MCP tool to highlight a line or range in the user's currently open pad via presence cursor
// Uses askThread (IPC request/response) for read-only pad content, IPC emit for the broadcast
import askThread from "../fun/askThread.mjs";

export const description = "Set a cursor/selection highlight in a pad to point out specific code lines to the user. Uses the presence system to show a visible cursor marker.";
export const scope = ["client", "assistant"];
export const category = "system";

export const inputSchema = {
    type: "object",
    properties: {
        file: {
            type: "string",
            description: "Absolute file path of the pad (must be currently open)",
        },
        line: {
            type: "number",
            description: "Line number to point to (1-based)",
        },
        endLine: {
            type: "number",
            description: "Optional end line for highlighting a range (1-based, inclusive)",
        },
    },
    required: ["file", "line"],
};

export default async function cursorPosition($function) {
    const { file, line, endLine } = $function.parameters || {};
    if (!file || !line) return { output: async () => ({ error: "file and line are required" }) };

    return {
        output: async () => {
            // Read pad content to calculate character positions
            const entry = await askThread("padDoc", { file });
            if (!entry) return { error: "Pad not open: " + file };

            const lines = entry.doc.split("\n");
            const targetLine = Math.max(1, Math.min(line, lines.length));
            const head = lines.slice(0, targetLine - 1).join("\n").length + (targetLine > 1 ? 1 : 0);
            const endTarget = endLine ? Math.max(1, Math.min(endLine, lines.length)) : targetLine;
            const anchor = endTarget === targetLine ? head : lines.slice(0, endTarget).join("\n").length;

            // Broadcast cursor via IPC to codepad thread
            ß.to("codepad").emit("mcp:presence:cursor", { file, head, anchor });

            return { ok: true, file, line: targetLine, endLine: endLine || null, head, anchor };
        },
    };
}
