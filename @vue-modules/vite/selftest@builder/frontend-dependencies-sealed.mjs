// @DOC Selftest verifying a post-boot frontendDependencies scan succeeds on the sealed builder namespace and keeps the boot-published ß.frontendDependencies
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import frontendDependencies from "../run@builder/frontendDependencies.mjs";
import resolveModuleVueDir from "../run@builder/resolveModuleVueDir.mjs";
import writeGenerated from "../run@builder/writeGenerated.mjs";
import vueTargetDirectories from "../fun@builder/vueTargetDirectories.mjs";

// Runs on builder because only there boot publishes ß.frontendDependencies before seal(ß): the sealed, read-only
// binding is what a vite-hmr rebuild met. On worker the key is absent, and the seal does not prevent new keys.
// The manual vite-hmr thread also holds the builder role and loads this test, but never publishes the binding: it skips.
export default async function frontendDependenciesSealedTest() {
    if (ß.THREAD !== "builder") return ß.selftest.skip("only the builder thread publishes ß.frontendDependencies at boot");
    const before = Object.getOwnPropertyDescriptor(ß, "frontendDependencies");
    assert.ok(before, "builder boot (bootstep 4500) must publish ß.frontendDependencies");
    assert.equal(before.writable, false, "the boot seal must have locked ß.frontendDependencies");
    assert.equal(typeof before.value, "object", "ß.frontendDependencies must hold the boot dependency graph");

    const buildname = ß.thread
        .list()
        .map((n) => ß.thread(n)?.roles?.servers?.build)
        .find(Boolean);
    assert.ok(buildname, "expected at least one frontend buildname in thread config");

    const tmpRoot = path.join(ß.RUNTIME.temporary, `selftest-fdeps-sealed-${Date.now()}-${Math.random().toString(16).slice(2)}`);
    const rootDir = path.join(tmpRoot, "vue");
    const overlayDir = path.join(tmpRoot, "src");
    await fs.mkdir(rootDir, { recursive: true });
    await fs.mkdir(overlayDir, { recursive: true });

    const ctx = { fun: { vueTargetDirectories }, run: { resolveModuleVueDir, writeGenerated }, debug() {} };

    try {
        const deps = await frontendDependencies.call(ctx, { buildname, root: rootDir, overlayDir, throwOnError: true });
        assert.equal(typeof deps, "object", "a post-boot scan must return its dependency graph");
        const content = await fs.readFile(path.join(rootDir, "available-modules.mjs"), "utf8");
        assert.match(content, /export const availableModules = new Set\(\[/, "a post-boot scan must regenerate available-modules.mjs");
        assert.equal(ß.frontendDependencies, before.value, "a post-boot scan must leave the boot-published graph in place");
    } finally {
        await fs.rm(tmpRoot, { recursive: true, force: true });
    }
}
