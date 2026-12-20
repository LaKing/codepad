// @DOC Confine a client-supplied path to a workspace/project root — the shared filesystem guard for
// every filetree handler, so a new handler cannot forget the check.
// (audit 2026-07-02 #002/#003/#004/#006, symlink containment #007)
//
// TWO GATES, in order:
//
//   1. LEXICAL — `path.resolve` + a trailing-separator prefix test against the workspace root.
//      Rejects `../` traversal, an absolute path outside root, and the sibling-prefix trick
//      ("<root>-evil"). Cheap, and it runs before any filesystem access.
//
//   2. CANONICAL — the gate this guard used to lack. The lexical test alone is defeated by an
//      IN-ROOT SYMLINK: `<root>/link -> /etc` resolves lexically inside root, passes, and then every
//      `fs` call follows it. That let recursive remove delete outside the workspace and upload write
//      outside it. So the target is canonicalized — via the nearest EXISTING ancestor, with the
//      not-yet-existing tail re-appended, so creating a new file still validates — and the result
//      must land inside a root we are actually allowed to serve.
//
// `allowedRoots` (array or provider function) widens gate 2 beyond the workspace root to the other
// ACTIVE project roots. That is deliberate and matches what the editor already permits: pad
// read/write validate against `Projects.activeRoots()`, and codepad has no per-project ACL. Without
// it, a legitimate cross-project symlink (a shared `workspace/` directory, a framework checkout)
// would render in the tree but refuse every operation. Everything outside all of them is refused.
//
// Returns the LEXICALLY resolved path (not the canonical one) so callers keep operating on the path
// the user chose; null on any rejection.
//
// KNOWN LIMIT — TOCTOU: validation and the subsequent `fs` call are separate syscalls, so a path
// component swapped for a symlink in between is not caught. Destructive handlers re-validate
// immediately before acting, which narrows the window but does not close it; closing it needs
// `O_NOFOLLOW`/fd-relative operations.
import path from "node:path";
import { realpathSync } from "node:fs";

// Canonicalize the nearest existing ancestor and re-append the tail that does not exist yet. Returns
// null when nothing on the path exists (so a caller cannot be tricked by a wholly imaginary path).
function realExistingPath(resolved) {
    let current = resolved;
    const tail = [];
    for (;;) {
        try {
            const real = realpathSync(current);
            return tail.length ? path.join(real, ...tail.reverse()) : real;
        } catch (e) {
            if (e.code !== "ENOENT" && e.code !== "ENOTDIR") return null;
            const parent = path.dirname(current);
            if (parent === current) return null; // reached the filesystem root
            tail.push(path.basename(current));
            current = parent;
        }
    }
}

function canonicalRoot(root) {
    try {
        return realpathSync(root);
    } catch {
        return path.resolve(root);
    }
}

function within(candidate, base) {
    return candidate === base || candidate.startsWith(base + path.sep);
}

export default function confineToRoot(root, target, allowedRoots = []) {
    if (typeof root !== "string" || root === "") return null;
    if (typeof target !== "string" || target === "") return null;
    if (target.includes("\0")) return null;

    // Gate 1 — lexical.
    const base = path.resolve(root);
    const resolved = path.resolve(base, target);
    if (!within(resolved, base)) return null;

    // Gate 2 — canonical.
    const real = realExistingPath(resolved);
    if (!real) return null;

    const extra = typeof allowedRoots === "function" ? allowedRoots() || [] : allowedRoots || [];
    const bases = [canonicalRoot(base)];
    for (const other of extra) {
        if (typeof other !== "string" || !other) continue;
        const canonical = canonicalRoot(other);
        if (!bases.includes(canonical)) bases.push(canonical);
    }

    if (!bases.some((b) => within(real, b))) return null;

    return resolved;
}
