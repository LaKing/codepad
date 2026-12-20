// @DOC Every language built on disk must be served from the index cache, not the no-index fallback
import assert from "node:assert/strict";
import { promises as fs } from "fs";
import path from "path";

export default async function () {
    const build = ß.thread().roles?.servers?.build;
    // No declared build (e.g. mcp): never receives index:init, self-load is
    // skipped, the catch-all serves the no-index page by design.
    if (!build) return;
    const dir = path.join(ß.RUNTIME.index, build);

    let entries;
    try {
        entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
        // no build output on disk (builder mid-rebuild or never ran) — nothing to assert
        return;
    }

    const onDisk = [];
    for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        try {
            await fs.access(path.join(dir, entry.name, "index.html"));
            onDisk.push(entry.name);
        } catch {
            continue;
        }
    }

    // A freshly built language may still be in flight (index:init IPC);
    // allow a short grace period before declaring the cache broken.
    let missing = [];
    for (let attempt = 0; attempt < 5; attempt++) {
        const cached = this.store.index.languages();
        missing = onDisk.filter((lang) => !cached.includes(lang));
        if (missing.length === 0) {
            const builds = this.store.index.builds();
            for (const lang of onDisk) {
                const manifest = JSON.parse(await fs.readFile(path.join(dir, lang, ".build-manifest.json"), "utf8"));
                assert.equal(builds[lang], manifest.fingerprint, "expected build for " + build + "/" + lang);
            }
            return;
        }
        await ß.sleep(1000);
    }
    throw new Error("index cache misses built languages: " + missing.join(", ") + " — the no-index page would be served");
}
