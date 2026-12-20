// @DOC Remove a selected npm workspace package manifests and node_modules before regeneration.
import path from "node:path";
import fs from "node:fs";


export default async function runNpmInstall({ directory }) {
    const cwd = directory;

    for (const file of ["package-lock.json", "package.json", "node_modules"]) {
        const filePath = path.resolve(cwd, file);
        if (fs.existsSync(filePath)) fs.rmSync(filePath, { recursive: true, force: true });
    }
}
