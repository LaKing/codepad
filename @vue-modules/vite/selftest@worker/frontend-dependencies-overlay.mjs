// @DOC Selftest verifying frontendDependencies resolves overlayDir, writes available-modules.mjs, and throws when throwOnError is true
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import frontendDependencies from "../run@builder/frontendDependencies.mjs";
import resolveModuleVueDir from "../run@builder/resolveModuleVueDir.mjs";
import writeGenerated from "../run@builder/writeGenerated.mjs";
import vueTargetDirectories from "../fun@builder/vueTargetDirectories.mjs";

export default async function frontendDependenciesOverlayTest() {
    const buildname = ß.thread
        .list()
        .map((n) => ß.thread(n)?.roles?.servers?.build)
        .find(Boolean);
    assert.ok(buildname, "expected at least one frontend buildname in thread config");

    const tmpRoot = path.join(ß.RUNTIME.temporary, `selftest-hmr-avail-${Date.now()}-${Math.random().toString(16).slice(2)}`);
    const rootDir = path.join(tmpRoot, "vue");
    const overlayDir = path.join(tmpRoot, "src");
    await fs.mkdir(rootDir, { recursive: true });
    await fs.mkdir(overlayDir, { recursive: true });

    const ctx = {
        fun: { vueTargetDirectories },
        run: { resolveModuleVueDir, writeGenerated },
        debug() {},
    };

    try {
        const deps = await frontendDependencies.call(ctx, { buildname, root: rootDir, overlayDir, throwOnError: true });
        assert.equal(typeof deps, "object", "frontendDependencies must succeed post-boot");
        const availPath = path.join(rootDir, "available-modules.mjs");
        const content = await fs.readFile(availPath, "utf8");
        assert.match(content, /export const availableModules = new Set\(\[/, "available-modules.mjs must export availableModules Set");
        assert.ok(content.includes('"boilerplate"'), "available-modules.mjs must include boilerplate module");

        // Broken impose() in an overlay file must throw (not process.exit) when throwOnError is true
        const bpCtx = this.ingress.ontest.extra(ß.module.boilerplate);
        const overlayBpVue = path.join(overlayDir, bpCtx.collection, "boilerplate", "vue");
        await fs.mkdir(overlayBpVue, { recursive: true });
        await fs.writeFile(path.join(overlayBpVue, "broken-impose.mjs"), 'impose("nonexistent_module_for_selftest");\n', "utf8");
        await assert.rejects(
            () => frontendDependencies.call(ctx, { buildname, root: rootDir, overlayDir, throwOnError: true }),
            /Unresolvable frontend dependencies/,
            "throwOnError: true must reject instead of exiting the process",
        );
    } finally {
        await fs.rm(tmpRoot, { recursive: true, force: true });
    }
}
