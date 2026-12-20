// @DOC Writes a generated file of the Vue tree (barrels, available-modules.mjs) only when its content changed, and replaces it in one rename
// Decision: a running Vite watches this tree (@vue-modules/vite-hmr). A rewrite with the same bytes is still an update to it,
// and a missing or half-written barrel breaks the import of an open tab, so an existing path always holds a complete file.
// Callers: run@builder/collect, run@builder/frontendDependencies and @vue-modules/vue-router run@builder/collect.
// Pitfall: the temporary name must not end in .mjs, or the collectors and Vite would take it for a module.
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

// → true when the file was written.
export default async function writeGenerated(file, content) {
    const current = await fs.readFile(file, "utf-8").catch((err) => {
        if (err.code !== "ENOENT") throw err;
        return null;
    });
    if (current === content) return false;
    // Not derived from the output name: a barrel is named after a source directory, and that name may be near the length limit.
    const temporary = path.join(path.dirname(file), `${randomUUID()}.tmp`);
    // "wx": the tree holds links to source files, so an existing entry is never opened. Only what this call created is removed.
    const handle = await fs.open(temporary, "wx");
    try {
        try {
            await handle.writeFile(content, "utf-8");
        } finally {
            await handle.close();
        }
        await fs.rename(temporary, file);
    } catch (err) {
        await fs.rm(temporary, { force: true });
        throw err;
    }
    return true;
}
