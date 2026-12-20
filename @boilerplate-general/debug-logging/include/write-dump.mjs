// @DOC Best-effort diagnostic spill sink: report an I/O failure without recursively invoking the logger.
import { writeFile, appendFile } from "node:fs/promises";
import { err as printError } from "./print.mjs";

export async function writeDump(filepath, text, append = false) {
    try {
        await (append ? appendFile : writeFile)(filepath, text);
        return true;
    } catch (error) {
        // One plain line, not a logger: a logger's long argument is spilled to a dump file again (logify.mjs).
        try {
            printError("Diagnostic dump write failed: " + String(error.code || "IO_ERROR"));
        } catch {
            // the log itself is unavailable: the caller still gets its false
        }
        return false;
    }
}
