// @DOC The skill linker's git guard: inside a work tree it lets the linker write or remove only git-ignored, untracked paths, and fails closed when git cannot answer.
import { promises as fs } from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

// A .git entry (directory or gitdir file) at cwd or above claims a work tree, whatever git then
// reports: git exits 128 both outside a repository and inside a broken one, so only the
// filesystem can tell "no work tree" (deployments) from "git failed" (fail closed).
async function claimsWorkTree(cwd) {
    let dir = path.resolve(cwd);
    for (;;) {
        try {
            await fs.lstat(path.join(dir, ".git"));
            return true;
        } catch (error) {
            if (error.code !== "ENOENT") return true;
        }
        const parent = path.dirname(dir);
        if (parent === dir) return false;
        dir = parent;
    }
}

async function git(cwd, args, input) {
    const child = execFileAsync("git", args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    if (input !== undefined) child.child.stdin.end(input);
    return await child;
}

// null: no work tree (deployments). { error }: inside a work tree but git failed — fail closed.
export async function gitGuard(cwd, targets) {
    if (!(await claimsWorkTree(cwd))) return null;
    try {
        const { stdout } = await git(cwd, ["rev-parse", "--is-inside-work-tree"]);
        if (stdout.trim() !== "true") throw new Error("not inside the work tree");
        const listed = await git(cwd, ["ls-files", "-z", "--", ...targets]);
        const tracked = new Set(listed.stdout.split("\0").filter(Boolean));
        const ignored = async (paths) => {
            try {
                const { stdout: out } = await git(cwd, ["check-ignore", "--no-index", "-z", "--stdin"], paths.join("\0") + "\0");
                return new Set(out.split("\0").filter(Boolean));
            } catch (error) {
                if (error.code === 1) return new Set();
                throw error;
            }
        };
        return { tracked, ignored };
    } catch (error) {
        return { error: String(error.stderr || error.message).trim().split("\n")[0] };
    }
}

// Reason the linker may not touch these paths of one skill, or null. An empty file list still
// checks the skill's SKILL.md path so an empty directory is not waved through.
export async function refusal(guard, target, name, files) {
    if (guard === null) return null;
    const paths = files.length ? files : [path.join(target, name, "SKILL.md")];
    if (guard.error) return `${target}/${name}: cannot verify git status (${guard.error}); nothing written`;
    const hit = paths.find((p) => guard.tracked.has(p));
    if (hit) return `${target}/${name} is tracked in git (${hit}); generated skill copies are written only to ignored paths — untrack it (git rm -r --cached)`;
    let ignored;
    try {
        ignored = await guard.ignored(paths);
    } catch (error) {
        return `${target}/${name}: cannot verify git ignore rules (${String(error.stderr || error.message).trim()}); nothing written`;
    }
    if (paths.some((p) => !ignored.has(p))) return `${target}/${name} is not git-ignored; add ${target}/ to .gitignore`;
    return null;
}
