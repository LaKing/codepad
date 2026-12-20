// @DOC Regression test for the filetree filesystem guard. The lexical gate alone was defeated by an
// IN-ROOT SYMLINK to a host directory — `<root>/escape -> /etc` resolves lexically inside root, so
// recursive remove could delete outside the workspace and upload could write outside it. This asserts
// the canonical gate closes that, that ordinary and not-yet-existing paths still resolve, and that a
// legitimate cross-project symlink remains usable only when that project root is allowed.
//
// Safe on a live thread: randomized mkdtemp fixtures, no watcher, no project registration, no shared
// state, and the guard is pure apart from reading the filesystem it is handed.
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import confine from "../fun/confineToRoot.mjs";

function assert(condition, message) {
    if (!condition) throw new Error("confine-to-root: " + message);
}

export default async function () {

    const base = await fs.mkdtemp(path.join(os.tmpdir(), "cp-confine-"));
    try {
    const root = path.join(base, "ws");
    const other = path.join(base, "other-project");
    const host = path.join(base, "host");
    await fs.mkdir(path.join(root, "sub"), { recursive: true });
    await fs.mkdir(path.join(other, "shared"), { recursive: true });
    await fs.mkdir(path.join(host, "etc"), { recursive: true });
    await fs.writeFile(path.join(root, "sub", "ok.txt"), "x");
    await fs.writeFile(path.join(other, "shared", "s.txt"), "x");
    await fs.writeFile(path.join(host, "etc", "shadow"), "root:x:");
    // the escape: an in-root symlink to a host directory
    await fs.symlink(host, path.join(root, "escape"));
    // a legitimate cross-project symlink
    await fs.symlink(path.join(other, "shared"), path.join(root, "shared"));
    const roots = [other];

    // --- traversal / lexical (must still hold) --------------------------------------------------
    assert(confine(root, "../outside") === null, "rejectsParentTraversal");
    assert(confine(root, "/etc/passwd") === null, "rejectsAbsoluteOutside");
    assert(confine(root, path.join(base, "ws-evil", "x")) === null, "rejectsSiblingPrefix");
    assert(confine(root, "") === null && confine(root, null) === null, "rejectsEmpty");
    assert(confine(root, "sub/ok\0.txt") === null, "rejectsNulByte");

    // --- THE BUG: in-root symlink to a host directory --------------------------------------------
    assert(confine(root, "escape/etc/shadow", roots) === null, "rejectsSymlinkEscape");
    assert(confine(root, "escape/etc", roots) === null, "rejectsSymlinkEscapeDir");
    assert(confine(root, "escape", roots) === null, "rejectsSymlinkItselfOutside");
    // ...and it USED to pass the lexical-only test, proving the test is meaningful
    const lexicalOnly = (rt, t) => { const b = path.resolve(rt); const x = path.resolve(b, t); return x === b || x.startsWith(b + path.sep); };
    assert(lexicalOnly(root, "escape/etc/shadow") === true, "oldGuardWouldHaveAllowedIt");

    // --- ordinary in-root paths still work --------------------------------------------------------
    assert(confine(root, "sub/ok.txt", roots) === path.join(root, "sub", "ok.txt"), "allowsNormalFile");
    assert(confine(root, ".", roots) === path.resolve(root), "allowsRootItself");
    assert(confine(root, "sub/brand-new.txt", roots) === path.join(root, "sub", "brand-new.txt"), "allowsNotYetExistingFile");
    assert(confine(root, "sub/a/b/c.txt", roots) === path.join(root, "sub", "a", "b", "c.txt"), "allowsNotYetExistingNestedDir");

    // --- legitimate cross-project symlink stays usable ---------------------------------------------
    assert(confine(root, "shared/s.txt", roots) === path.join(root, "shared", "s.txt"), "allowsCrossProjectSymlink");
    assert(confine(root, "shared/s.txt", []) === null, "rejectsCrossProjectWhenNotAllowed");
    assert(confine(root, "shared/s.txt", () => roots) === path.join(root, "shared", "s.txt"), "acceptsProviderFunction");


    } finally {
        await fs.rm(base, { recursive: true, force: true });
    }
}
