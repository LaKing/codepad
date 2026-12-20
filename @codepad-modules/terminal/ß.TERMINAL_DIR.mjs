// @DOC Global constant defining the directory for mirrored terminal session output files
// Creates var/codepad-terminal if it does not exist, returns the absolute path
import path from "node:path";
import fs from "node:fs";

export default function () {
    const dir = path.resolve("var/codepad-terminal");
    try {
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    } catch (e) {
        ß.err("Failed to create terminal mirror directory: " + e.message);
    }
    return dir;
}
