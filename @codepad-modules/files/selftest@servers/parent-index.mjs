// @DOC Regression: getTree renders an expanded folder from the registry's PARENT INDEX, not from a
// walk over every entry. Checks that the index tracks set/delete/re-set exactly, that getTree's
// output matches a brute-force reference built the old way (path.dirname over the whole map), and
// that the workspaces store attributes a changed path to the workspaces whose root contains it
// — the two halves of the "every folder click scans 100k entries and re-broadcasts every
// workspace" fix. It exercises the stores directly; it starts no watcher and fires no event.
//
// SAFE TO RUN ON A LIVE THREAD: the fixture is a randomly named mkdtemp directory, the registry
// keys it adds are removed one by one in the epilogue (never "everything since a snapshot"), and
// no workspace is created — `containing` is checked against the live map with paths that no real
// project root can contain.
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";

function assert(condition, message) {
    if (!condition) throw new Error("parent-index: " + message);
}

// The old getSubTree, verbatim in spirit: one full pass per folder.
function referenceTree(entries, root, subdirs) {
    const sub = (dir) => {
        const dirs = new Map();
        const files = new Map();
        for (const [entry, details] of entries) {
            if (path.dirname(entry) !== dir) continue;
            const rel = path.relative(root, entry);
            if (details.dir) dirs.set(rel, { ...details });
            if (details.file) files.set(rel, { ...details });
        }
        const out = {};
        for (const k of Array.from(dirs.keys()).sort()) out[k] = dirs.get(k);
        for (const k of Array.from(files.keys()).sort()) out[k] = files.get(k);
        return out;
    };
    const tree = sub(root);
    for (const subdir of subdirs) {
        let pointer = tree;
        const parts = [];
        for (const part of subdir.split("/")) {
            parts.push(part);
            const rel = parts.join("/");
            if (!pointer[rel]) break;
            pointer = pointer[rel];
            if (!pointer.tree) pointer.tree = sub(path.join(root, rel));
            pointer = pointer.tree;
        }
    }
    return tree;
}

function ancestorsOf(p) {
    const out = [];
    let current = p;
    while (current && current !== "/" && current !== path.dirname(current)) {
        out.push(current);
        current = path.dirname(current);
    }
    return out;
}

export default async function () {
    const Files = this.store.Files;
    const Workspaces = this.store.Workspaces;
    const { entries } = await Files();
    assert(typeof entries.childrenOf === "function", "registry is not the indexed Map");

    const base = await fs.mkdtemp(path.join(os.tmpdir(), "cp-pindex-"));
    const ownedAncestors = ancestorsOf(base).filter((p) => !entries.has(p));
    const before = new Set(entries.keys());

    let testError = null;
    try {
        await fs.mkdir(path.join(base, "a", "deep"), { recursive: true });
        await fs.mkdir(path.join(base, "b"), { recursive: true });
        await fs.writeFile(path.join(base, "top.txt"), "x");
        await fs.writeFile(path.join(base, "a", "one.txt"), "x");
        await fs.writeFile(path.join(base, "a", "deep", "two.txt"), "x");
        await fs.writeFile(path.join(base, "b", "three.txt"), "x");

        await Files.createDirectory({ directory: path.join(base, "a", "deep") });
        await Files.createDirectory({ directory: path.join(base, "b") });
        for (const [d, f] of [[base, "top.txt"], [path.join(base, "a"), "one.txt"], [path.join(base, "a", "deep"), "two.txt"], [path.join(base, "b"), "three.txt"]])
            await Files.createFile({ directory: d, filename: f });

        // Index reflects exactly the registered children.
        const topChildren = entries.childrenOf(base);
        assert(topChildren.size === 3, `expected 3 children of base, got ${topChildren.size}`);
        assert(topChildren.get(path.join(base, "a"))?.dir === true, "a is not indexed as a dir");
        assert(topChildren.get(path.join(base, "top.txt"))?.file === true, "top.txt is not indexed as a file");
        assert(entries.childrenOf(path.join(base, "a", "deep")).size === 1, "deep should have one child");
        assert(entries.childrenOf(path.join(base, "nope")).size === 0, "unknown dir must yield an empty map");

        // getTree === brute-force reference, for the collapsed and the expanded shape.
        for (const subdirs of [new Set(), new Set(["a"]), new Set(["a", "a/deep", "b", "missing"])]) {
            const { tree } = Files.getTree({ root: base, subdirs });
            const ref = referenceTree(entries, base, subdirs);
            assert(JSON.stringify(tree) === JSON.stringify(ref), `tree differs from reference for subdirs ${[...subdirs].join(",")}`);
        }
        const expanded = Files.getTree({ root: base, subdirs: new Set(["a", "a/deep"]) }).tree;
        assert(expanded.a.tree["a/deep"].tree["a/deep/two.txt"]?.file === true, "expanded nested file missing");

        // Delete drops from the index; re-set replaces the indexed value, not duplicates it.
        await Files.deleteFile({ directory: path.join(base, "a"), filename: "one.txt" });
        assert(!entries.childrenOf(path.join(base, "a")).has(path.join(base, "a", "one.txt")), "deleted file still indexed");
        entries.set(path.join(base, "top.txt"), { file: true, marker: 1 });
        entries.set(path.join(base, "top.txt"), { file: true, marker: 2 });
        assert(entries.childrenOf(base).size === 3, "re-set duplicated an index entry");
        assert(entries.childrenOf(base).get(path.join(base, "top.txt")).marker === 2, "re-set kept the stale value");
        assert(Files.getTree({ root: base }).tree["top.txt"].marker === 2, "getTree reads a stale value");

        // Subtree delete clears the index for every descendant.
        await Files.deleteDirectory({ directory: path.join(base, "a") });
        assert(entries.childrenOf(path.join(base, "a")).size === 0, "deleteDirectory left children indexed");
        assert(entries.childrenOf(path.join(base, "a", "deep")).size === 0, "deleteDirectory left grandchildren indexed");
        assert(entries.childrenOf(base).size === 2, "deleteDirectory did not unindex the dir itself");

        // Attribution: no live workspace root can contain a fresh mkdtemp path.
        assert(Workspaces.containing(path.join(base, "b", "three.txt")).length === 0, "fixture path attributed to a live workspace");
        assert(Workspaces.containing("").length === 0 && Workspaces.containing(undefined).length === 0, "bad input must attribute nothing");
        const ws = Workspaces.read();
        for (const [name, details] of Object.entries(ws)) {
            const inside = path.join(details.root, "zzz-parent-index-probe");
            assert(Workspaces.containing(inside).includes(name), `${name} does not claim a path under its own root`);
            assert(!Workspaces.containing(details.root + "-sibling/x").includes(name), `${name} claims a sibling root on a non-boundary`);
        }
        const some = Workspaces.readSome(Object.keys(ws).slice(0, 1));
        assert(Object.keys(some).length === Math.min(1, Object.keys(ws).length), "readSome returned the wrong number of workspaces");
        assert(Object.keys(Workspaces.readSome(["no-such-workspace-" + Date.now()])).length === 0, "readSome invented a workspace");
    } catch (e) {
        testError = e;
    }

    // Epilogue: remove only what this fixture caused.
    for (const key of Array.from(entries.keys())) if (key === base || key.startsWith(base + path.sep)) entries.delete(key);
    for (const p of ownedAncestors) entries.delete(p);
    await fs.rm(base, { recursive: true, force: true });
    for (const key of entries.keys()) assert(!(key === base || key.startsWith(base + path.sep)), `teardown left a fixture entry behind: ${key}`);
    for (const key of before) assert(entries.has(key), `teardown removed a pre-existing registry entry: ${key}`);
    for (const p of ownedAncestors) assert(entries.childrenOf(p).size === 0, `teardown left index children under ${p}`);

    if (testError) throw testError;
}
