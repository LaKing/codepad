// @DOC RPC handler to write file content - uses write queue for debouncing, respects readonly mode
// Empty content triggers file deletion; creates parent directories as needed
import { promises as fs } from "fs";
import path from "node:path";

const Q = new Map();

export default async function ({ file, content = "" }) {
    this.ntc(file, content.length);

    // If the system is in read-only mode, log a notice and return
    if (ß.READONLY) {
        this.ntc("readonly mode");
        return { err: null };
    }

    if (!file) {
        this.err("No file argument for write");
        return { err: "No file argument for write" };
    }

    // activeRoots(), not list(): a project that failed to activate is registered but never
    // initialized, and must not confer read/write authority over its tree.
    const roots = this.Projects.activeRoots();
    if (!this.Files.validatePath(file, roots)) {
        this.err("Path outside project boundary: " + file);
        return { err: "Invalid file path" };
    }

    if (content.length === 0) {
        // If content is empty, remove the file
        try {
            await fs.unlink(file); // Remove the file if it exists
            this.store.Pads.deleteFile(file);
        } catch (err) {
            this.err(`Failed to remove file: ${file}`, err);
            return { err };
        }
    } else {
        // Debounce: always keep only the latest content for this file
        Q.set(file, content);
        const filesStore = this.Files;

        await ß.sleep(100);

        // Only the last caller (whose content is still in Q) does the write
        if (Q.get(file) !== content) return { err: null };
        Q.delete(file);

        try {
            await fs.mkdir(path.dirname(file), { recursive: true });
            await fs.writeFile(file, content);
            filesStore.write(file, content);
        } catch (err) {
            this.err(`Failed to write file: ${file}`, err);
            return { err };
        }
    }

    return { err: null };
}
