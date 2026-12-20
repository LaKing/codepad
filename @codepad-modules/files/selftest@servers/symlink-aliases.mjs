// @DOC Regression tests for symlink containment, the alias registry, and getTree's refusal to
// fabricate nodes. It exercises the files store directly — it does NOT cover processEvent, runtime
// link adoption, Workspaces pruning, refresh error handling or project discovery. It runs on the
// real module context, so it also proves the `this.scanConfinement` wiring both scanners depend on.
//
// SAFE TO RUN ON A LIVE THREAD, by construction:
//   - fixtures live under a randomly named mkdtemp directory, so no fixed name can collide with a
//     real project, workspace or path;
//   - it starts no watcher, registers no project, and fires no projectLoaded — so it creates no
//     Workspaces entries, no Logs polling intervals and no child processes;
//   - it exercises no error path that logs through đ, so verify.sh's post-test red-log scan stays
//     clean;
//   - the epilogue removes every registry entry and alias generation it created, so the live Files
//     store is left exactly as it was found.
//
// The watcher-lifecycle, project-discovery and workspace-state suites are deliberately NOT here:
// they need a spawn seam and Logs/Workspaces teardown before they can run against a live thread.
// They exist as out-of-thread integration tests and are not wired into tests.sh.
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";

function assert(condition, message) {
    if (!condition) throw new Error("symlink-aliases: " + message);
}

export default async function () {
    const Files = this.store.Files;

    assert(typeof this.scanConfinement === "function", "scanConfinement missing from the module context — module@servers.mjs must return it");

    const base = await fs.mkdtemp(path.join(os.tmpdir(), "cp-alias-"));
    const projA = path.join(base, "a-project");
    const projB = path.join(base, "b-project");
    const outside = path.join(base, "outside");

    try {
        await fs.mkdir(path.join(projA, "sub", "deep"), { recursive: true });
        await fs.mkdir(path.join(projB, "target"), { recursive: true });
        await fs.mkdir(path.join(outside, "secret"), { recursive: true });
        await fs.writeFile(path.join(projB, "target", "one.txt"), "1");
        await fs.writeFile(path.join(projB, "target", "two.txt"), "2");
        await fs.writeFile(path.join(outside, "secret", "shadow"), "root:x:");
        await fs.writeFile(path.join(projA, "sub", "deep", "leaf.txt"), "x");

        // Two links to the SAME target: both are real places in the tree, both must work.
        await fs.symlink(path.join(projB, "target"), path.join(projA, "first"));
        await fs.symlink(path.join(projB, "target"), path.join(projA, "second"));
        // Containment: a link out of every project root is a leaf, never descended.
        await fs.symlink(outside, path.join(projA, "pwn"));
        // Cycle: a link back to an INTERMEDIATE ancestor, reached through a symlinked spelling.
        await fs.symlink(path.join(projA, "sub"), path.join(projA, "sub", "deep", "backref"));

        const roots = [projA, projB];
        await Files.rescan(projA, roots, "a-project");
        await Files.rescan(projB, roots, "b-project");

        const under = async (p) => {
            const { entries } = await Files();
            let n = 0;
            for (const k of entries.keys()) if (k.startsWith(p + path.sep)) n++;
            return n;
        };

        assert((await under(path.join(projA, "first"))) === 2, "first symlink did not populate");
        assert((await under(path.join(projA, "second"))) === 2, "second symlink to the same target stayed empty (global visited-set regression)");
        assert((await under(path.join(projA, "pwn"))) === 0, "containment breached — a link outside every project root was descended");
        assert(!!Files.get(path.join(projA, "pwn")), "an out-of-root link must still be registered as a leaf");

        // The cycle must be refused outright — not merely bounded by the depth cap. Anything above
        // zero means an ancestor was reachable under a second spelling and the subtree was walked
        // again before the cap stopped it.
        const loopDepth = await under(path.join(projA, "sub", "deep", "backref"));
        assert(loopDepth === 0, `cycle guard let the subtree duplicate (${loopDepth} entries under the backref)`);

        // Both aliases resolve, carry the owning project AND the owning root.
        const mapped = await Files.aliasDirectories(path.join(projB, "target"));
        assert(mapped.length === 2, `expected 2 aliases for the shared target, got ${mapped.length}`);
        assert(mapped.every((m) => m.project === "a-project"), "alias lost its owning project");
        assert(mapped.every((m) => m.root === projA), "alias lost its owning root — a nested runtime alias would be filed under the wrong generation");

        // A nested path under the target maps through to both links.
        const nested = await Files.aliasDirectories(path.join(projB, "target", "inner"));
        assert(nested.some((m) => m.directory === path.join(projA, "first", "inner")), "nested alias path did not map");

        // dropAlias retires exactly one mirror and its subtree, leaving the sibling intact.
        const dropped = Files.dropAlias({ root: projA, link: path.join(projA, "first") });
        assert(dropped === 1, `dropAlias removed ${dropped} aliases, expected 1`);
        assert((await under(path.join(projA, "first"))) === 0, "dropAlias left the mirrored subtree behind");
        assert((await under(path.join(projA, "second"))) === 2, "dropAlias collaterally removed the sibling mirror");

        // getTree must not fabricate a node for an expanded folder that no longer exists.
        await Files.deleteDirectory({ directory: path.join(projA, "sub", "deep") });
        const { tree } = Files.getTree({ root: projA, subdirs: new Set(["sub", "sub/deep"]) });
        assert(!!tree["sub"], "surviving directory disappeared from the tree");
        assert(tree["sub"].tree["sub/deep"] === undefined, "getTree fabricated a ghost node for a deleted folder");

        // An alias whose TARGET disappears must not survive as a ghost: the delete event is
        // addressed to the target's parent and can never reach the link by fan-out.
        // Returns RECORDS, not a count — `records >= 1` coerces the array to NaN and is always false.
        const orphaned = Files.dropAliasesForTarget(path.join(projB, "target"));
        assert(Array.isArray(orphaned) && orphaned.length >= 1, "an alias pointing at a deleted target was not retired");
        const record = orphaned.find((r) => r.link === path.join(projA, "second"));
        assert(record, "the removed-alias record does not name the link that vanished");
        assert(record.root === projA, `removed-alias record lost its owner root (got ${record.root})`);
        assert(record.project === "a-project", `removed-alias record lost its owner project (got ${record.project})`);
        assert((await under(path.join(projA, "second"))) === 0, "the mirrored subtree of a deleted target survived");
    } finally {
        // Leave the live registry exactly as found: drop this test's alias generations and every
        // entry under the fixture tree before the directory itself goes away.
        Files.clearAliases(projA);
        Files.clearAliases(projB);
        Files.clearRoot(base);
        await fs.rm(base, { recursive: true, force: true });
    }
}
