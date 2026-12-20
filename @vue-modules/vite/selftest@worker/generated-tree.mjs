// @DOC Selftest: collecting a Vue tree again leaves unchanged barrels, available-modules.mjs and links untouched, and a changed barrel is never missing or partial to a reader
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import collect from "../run@builder/collect.mjs";
import frontendDependencies from "../run@builder/frontendDependencies.mjs";
import resolveModuleVueDir from "../run@builder/resolveModuleVueDir.mjs";
import uplink from "../run@builder/uplink.mjs";
import vueTargetDirectories from "../fun@builder/vueTargetDirectories.mjs";
import writeGenerated from "../run@builder/writeGenerated.mjs";

const identity = async (file) => {
    const { ino, mtimeNs } = await fs.lstat(file, { bigint: true });
    return `${ino} ${mtimeNs}`;
};

async function snapshot(root) {
    const entries = await fs.readdir(root, { withFileTypes: true });
    const kept = entries.filter((entry) => entry.isFile() || entry.isSymbolicLink());
    return Object.fromEntries(await Promise.all(kept.map(async ({ name }) => [name, await identity(path.join(root, name))])));
}

// A barrel is named after its source directory: a name the filesystem accepts must be collected, whatever the temporary file is called.
async function longNameCase({ buildname, root, overlayDir }) {
    const directory = "l".repeat(220) + "-components";
    const { collection } = ß.ModuleManager.getModuleContext("boilerplate");
    const source = path.join(overlayDir, collection, "boilerplate", "vue", directory);
    await fs.mkdir(source, { recursive: true });
    await fs.writeFile(path.join(source, "LongName.vue"), "<template><div /></template>\n");
    const names = await collect.call({ fun: { vueTargetDirectories }, run: { resolveModuleVueDir, writeGenerated } }, { buildname, root, overlayDir });
    const barrel = directory + ".mjs";
    assert.equal(Buffer.byteLength(barrel), 235);
    assert.ok(names.includes(barrel), "a barrel with a long name is collected");
    assert.match(await fs.readFile(path.join(root, barrel), "utf-8"), /export \{ LongName \};/);
    assert.deepEqual((await fs.readdir(root)).sort(), [...names].sort(), "no temporary file is left beside the barrels");
}

async function rebuildCases({ buildname, root, overlayDir }) {
    const errors = [];
    const ctx = { fun: { vueTargetDirectories }, run: { resolveModuleVueDir, writeGenerated }, debug() {}, error: (...args) => errors.push(args.join(" ")) };
    const rebuild = async () => {
        const names = await collect.call(ctx, { buildname, root, overlayDir });
        await uplink.call(ctx, { buildname, root, overlayDir });
        await frontendDependencies.call(ctx, { buildname, root, overlayDir, throwOnError: true });
        return names;
    };
    const names = await rebuild();
    assert.ok(names.length > 0, "collect returns the barrels it generated");
    const before = await snapshot(root);
    for (const name of [...names, "available-modules.mjs", "boilerplate"]) assert.ok(before[name], name + " is in the tree");
    assert.deepEqual(await rebuild(), names, "an unchanged barrel is still named");
    assert.deepEqual(await snapshot(root), before, "a rebuild without a change touches no generated file and no link");

    const link = path.join(root, "boilerplate");
    const source = await fs.readlink(link);
    await fs.unlink(link);
    await fs.symlink(overlayDir, link);
    await rebuild();
    assert.equal(await fs.readlink(link), source, "a wrong link is replaced");
    assert.deepEqual(errors, [], "no link failed");
}

async function readerCases(dir) {
    const file = path.join(dir, "x-components.mjs");
    const versions = ["a", "b"].map((letter) => letter.repeat(512 * 1024));
    await writeGenerated(file, versions[0]);
    let done = false;
    let reads = 0;
    const reader = (async () => {
        while (!done) {
            assert.ok(versions.includes(await fs.readFile(file, "utf-8")), "a reader saw a partial barrel");
            reads++;
        }
    })();
    reader.catch(() => {});
    for (let i = 1; i <= 60; i++) assert.equal(await writeGenerated(file, versions[i % 2]), true);
    done = true;
    await reader;
    assert.ok(reads > 0, "the reader ran during the writes");
    assert.equal(await writeGenerated(file, versions[0]), false, "the same content is not written");
    const blocked = path.join(dir, "blocked.mjs");
    await fs.mkdir(blocked);
    await assert.rejects(writeGenerated(blocked, "x"), "a path that cannot be replaced is an error, not a direct write");
    assert.deepEqual((await fs.readdir(dir)).sort(), ["blocked.mjs", "x-components.mjs"], "no temporary file is left");
}

async function temporaryCases(dir) {
    // uplink links every file of the build's own directory into the tree, so any name there may be a link to a source file.
    const asset = path.join(dir, "asset");
    const linked = path.join(dir, "available-modules.mjs.tmp");
    const file = path.join(dir, "available-modules.mjs");
    await fs.writeFile(asset, "original asset");
    await fs.symlink(asset, linked);
    assert.equal(await writeGenerated(file, "generated"), true);
    assert.equal(await fs.readFile(asset, "utf-8"), "original asset", "a linked source file is not written");
    assert.equal(await fs.readlink(linked), asset, "its link stays");
    assert.ok((await fs.lstat(file)).isFile(), "the generated path is a file of its own");
    assert.equal(await fs.readFile(file, "utf-8"), "generated");

    const entries = (await fs.readdir(dir)).sort();
    await assert.rejects(writeGenerated(file, {}), "a failed write is an error");
    assert.equal(await fs.readFile(file, "utf-8"), "generated", "a failed write leaves the previous file");
    assert.deepEqual((await fs.readdir(dir)).sort(), entries, "a failed write removes its temporary file and nothing else");
    // The destination becomes a directory while the content is written, so it is the rename that fails.
    const taken = path.join(dir, "taken.mjs");
    const content = (async function* () {
        await fs.mkdir(taken);
        yield "x";
    })();
    await assert.rejects(writeGenerated(taken, content), "a failed rename is an error");
    assert.deepEqual((await fs.readdir(dir)).sort(), [...entries, "taken.mjs"].sort(), "a failed rename removes its temporary file and nothing else");
}

export default async function generatedTreeTest() {
    const buildname = ß.thread
        .list()
        .map((n) => ß.thread(n)?.roles?.servers?.build)
        .find(Boolean);
    assert.ok(buildname, "expected at least one frontend buildname in thread config");
    const tmpRoot = path.join(ß.RUNTIME.temporary, `selftest-generated-tree-${Date.now()}-${Math.random().toString(16).slice(2)}`);
    const dirs = Object.fromEntries(["vue", "src", "long", "longSrc", "writes", "temporary"].map((name) => [name, path.join(tmpRoot, name)]));
    try {
        for (const dir of Object.values(dirs)) await fs.mkdir(dir, { recursive: true });
        await longNameCase({ buildname, root: dirs.long, overlayDir: dirs.longSrc });
        await rebuildCases({ buildname, root: dirs.vue, overlayDir: dirs.src });
        await readerCases(dirs.writes);
        await temporaryCases(dirs.temporary);
    } finally {
        await fs.rm(tmpRoot, { recursive: true, force: true });
    }
}
