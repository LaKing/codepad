// @DOC Regression (auditor-1-004): the users root is excluded from commits and deploys as a real directory AND as a root-level symlink — the exact `/users` line in .gitignore and `--exclude='/users'` in deploy.sh, verified with real git and rsync probes against a destination that must keep its credential marker.
// Safe on a live thread: scratch repositories and rsync trees under a randomized mkdtemp, removed at the end.
/* global ß */
import fs from "node:fs/promises";
import path from "node:path";
import { execFile as execFileCallback } from "node:child_process";
import { promisify } from "node:util";

const execFile = promisify(execFileCallback);

function assert(condition, message) {
    if (!condition) throw new Error("users-root-exclusion: " + message);
}

async function run(command, args, cwd) {
    try {
        return await execFile(command, args, { cwd, env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0" } });
    } catch (error) {
        if (error.code === "ENOENT") throw new Error("users-root-exclusion: " + command + " is not on PATH — the commit and deploy paths themselves need it");
        throw error;
    }
}

async function shape(source, kind, outside) {
    await fs.rm(path.join(source, "users"), { recursive: true, force: true });
    if (kind === "dir") {
        await fs.mkdir(path.join(source, "users", "alice"), { recursive: true });
        await fs.writeFile(path.join(source, "users", "alice", ".hash"), "digest\n");
    } else {
        await fs.symlink(outside, path.join(source, "users"));
    }
}

async function freshDestination(base) {
    const destination = path.join(base, "dst");
    await fs.rm(destination, { recursive: true, force: true });
    await fs.mkdir(path.join(destination, "users"), { recursive: true });
    await fs.writeFile(path.join(destination, "users", "credential-marker"), "keep\n");
    return destination;
}

export default async function () {
    const gitignore = await fs.readFile(path.join(ß.CWD, ".gitignore"), "utf8");
    const deploy = await fs.readFile(path.join(ß.CWD, "deploy.sh"), "utf8");
    assert(gitignore.split("\n").includes("/users"), ".gitignore must contain the exact line /users (no trailing slash)");
    assert(deploy.includes("--exclude='/users'"), "deploy.sh pass 1 must carry --exclude='/users' (no trailing slash)");
    assert(!deploy.includes("--exclude='/users/'") && !gitignore.split("\n").includes("/users/"), "the directory-only pattern must not be what the protection relies on");
    const passOne = deploy.slice(deploy.indexOf("pass 1/3"), deploy.indexOf("pass 2/3"));
    assert(/--delete[\s\S]*--exclude='\/users'/.test(passOne), "the exclusion sits in the authoritative --delete pass");

    await fs.mkdir(ß.RUNTIME.temporary, { recursive: true });
    const base = await fs.mkdtemp(path.join(ß.RUNTIME.temporary, "cp-users-excl-"));
    try {
        const outside = path.join(base, "outside");
        await fs.mkdir(path.join(outside, "alice"), { recursive: true });
        await fs.writeFile(path.join(outside, "alice", ".hash"), "digest\n");

        for (const kind of ["dir", "link"]) {
            // --- Git: the real .gitignore bytes, both shapes ignored -------------------------------
            const repo = path.join(base, "repo-" + kind);
            await fs.mkdir(repo);
            await run("git", ["init", "-q", repo], base);
            await fs.writeFile(path.join(repo, ".gitignore"), gitignore);
            await fs.writeFile(path.join(repo, "app.mjs"), "code\n");
            await shape(repo, kind, outside);
            await run("git", ["-C", repo, "check-ignore", "-q", "users"], repo);
            const { stdout: status } = await run("git", ["-C", repo, "status", "--porcelain", "--untracked-files=all"], repo);
            assert(!status.split("\n").some((line) => /\busers\b/.test(line)), "git status must not list users (" + kind + "): " + status);

            // --- rsync: deploy pass-1 flags, git_commit flags, and the flag-independent shape -------
            const source = path.join(base, "src-" + kind);
            await fs.mkdir(source, { recursive: true });
            await fs.writeFile(path.join(source, "app.mjs"), "code\n");
            await shape(source, kind, outside);
            const excludeFrom = path.join(base, "combined.gitignore");
            await fs.writeFile(excludeFrom, gitignore);
            const probes = [
                ["deploy pass 1", ["-a", "--checksum", "--copy-unsafe-links", "--delete", "--exclude=/users"]],
                ["git_commit", ["-aL", "--exclude-from=" + excludeFrom]],
                ["plain -a --delete", ["-a", "--delete", "--exclude=/users"]],
            ];
            for (const [label, flags] of probes) {
                const destination = await freshDestination(base);
                const { stdout } = await run("rsync", [...flags, "-i", source + "/", destination + "/"], base);
                assert(!/\busers\b/.test(stdout), label + " (" + kind + ") transferred users: " + stdout);
                const marker = await fs.readFile(path.join(destination, "users", "credential-marker"), "utf8").catch(() => null);
                assert(marker === "keep\n", label + " (" + kind + ") destroyed the destination's users directory");
                const entry = await fs.lstat(path.join(destination, "users"));
                assert(entry.isDirectory() && !entry.isSymbolicLink(), label + " (" + kind + ") replaced the destination's users directory");
                assert(await fs.readFile(path.join(destination, "app.mjs"), "utf8") === "code\n", label + " (" + kind + ") did not copy code");
            }
        }
    } finally {
        await fs.rm(base, { recursive: true, force: true });
    }
}
