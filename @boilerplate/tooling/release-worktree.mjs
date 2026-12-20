// @DOC Release selection without writing: the files and receipt a worktree release would carry (release-image.mjs prepare and describe).
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import * as receipts from "./release-receipt.mjs";
import { applicationManifests, frameworkScope } from "./release-scope.mjs";

const { codePointCompare, safePath, readJson } = receipts;
const PRIVATE_PARTS = new Set(["secrets", "node_modules", ".git"]);
const INSTANCE_STATE = new Set(["runtime", "datastore", "config", "secrets", ".env", ".git", "fox-release", "node_modules"]);

// Scope paths are literal: a per-module entry named "alpha*" must not also select "alphabeta". No optional locks:
// `git status` would otherwise refresh the index, and quick-deploy.sh --plan must leave the checkout unwritten.
const GIT_ENV = { ...process.env, GIT_LITERAL_PATHSPECS: "1", GIT_OPTIONAL_LOCKS: "0" };
export const git = (repo, ...args) => execFileSync("git", ["-C", String(repo), ...args], { env: GIT_ENV, maxBuffer: Infinity, stdio: ["pipe", "pipe", "inherit"] });
export const zeroSeparated = (buffer) => [...new Set(buffer.toString("utf8").split("\0").filter(Boolean))].sort(codePointCompare);

export function refusePrivate(parts, prefix) {
    if (parts.some((part) => PRIVATE_PARTS.has(part))) throw new Error(prefix + parts.join("/"));
}

// The WORKING TREE as everyone left it — humans, agents and devpanel patches alike: every tracked file still present
// plus every untracked file Git does not ignore. Ignored state (node_modules, runtime, generated output) never ships,
// and the explicitly preserved host artifacts stay the host's own. Yields { parts, source, executable }.
export function* worktreeEntries(repo, scope, preserved = []) {
    const root = fs.realpathSync(repo);
    for (const name of zeroSeparated(git(repo, "ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...scope))) {
        const parts = safePath(name);
        const relative = parts.join("/");
        if (preserved.some((kept) => relative === kept || relative.startsWith(kept + "/"))) continue;
        refusePrivate(parts, "Private/generated content in release scope: ");
        let source = path.join(root, ...parts);
        const stat = fs.lstatSync(source, { throwIfNoEntry: false });
        if (!stat) continue; // tracked but deleted in the working tree
        if (stat.isSymbolicLink()) {
            let target = null;
            try {
                target = fs.realpathSync(source);
            } catch {
                // A dangling link names no file; refused below.
            }
            if (target === null || !fs.statSync(target).isFile() || !(target === root || target.startsWith(root + path.sep))) {
                throw new Error("Symlink in release scope does not name a file inside the repository: " + relative);
            }
            source = target;
        }
        if (!fs.statSync(source).isFile()) continue;
        let executable = true;
        try {
            fs.accessSync(source, fs.constants.X_OK);
        } catch {
            executable = false;
        }
        yield { parts, source, executable };
    }
}

const dirtyCount = (repo, scope) =>
    git(repo, "status", "--porcelain", "--untracked-files=all", "--", ...scope)
        .toString("utf8")
        .split("\n")
        .filter(Boolean).length;
const revision = (repo) => git(repo, "rev-parse", "HEAD").toString().trim();

// What a release of these checkouts selects: revisions, roots, pathspecs and the carried root files.
export function releaseSelection({ framework, application, worktree }) {
    const frameworkRevision = revision(framework);
    const applicationRevision = revision(application);
    const scope = worktree
        ? readJson(path.join(application, "deployment-scope.json"))
        : JSON.parse(git(application, "show", applicationRevision + ":deployment-scope.json").toString("utf8"));
    const roots = [...scope.frameworkCollections, ...scope.applicationCollections];
    const files = scope.applicationFiles;
    if (new Set([...roots, ...files]).size !== roots.length + files.length) throw new Error("Duplicate deployment roots");
    for (const value of [...roots, ...files]) {
        if (INSTANCE_STATE.has(value)) throw new Error("Instance state is not deployment scope: " + value);
        if (safePath(value).length !== 1) throw new Error("Deployment roots must be top-level entries");
    }
    const preserved = scope.preservedCollectionPaths ?? [];
    const frameworkPathspecs = frameworkScope(application, framework, scope.frameworkCollections);
    const listed = (rel) => zeroSeparated(git(application, "ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", rel)).length > 0;
    const present = (rel) => (listed(rel) && fs.existsSync(path.join(application, rel))) || (!worktree && git(application, "ls-tree", applicationRevision, "--", rel).length > 0);
    const carried = applicationManifests([...roots, ...files], present);
    const applicationPathspecs = [...scope.applicationCollections, ...files, ...carried, "deployment-scope.json"];
    return { framework, application, worktree, frameworkRevision, applicationRevision, roots, files, carried, preserved, frameworkPathspecs, applicationPathspecs };
}

export function receiptOf(s, files) {
    return {
        schema: 1,
        frameworkRevision: s.frameworkRevision,
        applicationRevision: s.applicationRevision,
        collections: s.roots,
        source: s.worktree ? "worktree" : "commits",
        uncommitted: s.worktree
            ? { framework: dirtyCount(s.framework, s.frameworkPathspecs), application: dirtyCount(s.application, s.applicationPathspecs) }
            : { framework: 0, application: 0 },
        rootFiles: [...s.files, ...s.carried, "deployment-scope.json"],
        preservedCollectionPaths: s.preserved,
        preserved: ["fox-release", "config", "secrets", ".env", "datastore"],
        files,
    };
}

// The receipt `prepare --worktree` would write for the trees as they are now, byte for byte, read in place: nothing
// is written (quick-deploy.sh plans from it before its first mutation and compares it with the imaged receipt).
export function describeWorktree({ framework, application }) {
    const s = releaseSelection({ framework, application, worktree: true });
    const entries = [];
    const seen = new Set();
    for (const [repo, scope] of [
        [framework, s.frameworkPathspecs],
        [application, s.applicationPathspecs],
    ]) {
        for (const { parts, source, executable } of worktreeEntries(repo, scope, s.preserved)) {
            const name = parts.join("/");
            if (seen.has(name)) throw new Error("Overlapping release ownership: " + name);
            seen.add(name);
            entries.push([name, { sha256: receipts.sha256File(source), mode: executable ? 0o755 : 0o644 }]);
        }
    }
    return receipts.serializeReceipt(receiptOf(s, Object.fromEntries(entries.sort(([a], [b]) => codePointCompare(a, b)))));
}
