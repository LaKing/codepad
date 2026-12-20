// @DOC The config/secrets directory lease: kernel-owned (the pipe closes on caller death, releasing flock without stale-owner guessing), taken by every process that writes there.
// Core, because its takers are the config loader in each thread and the standalone credential tools
// (@boilerplate/tooling/mcp-token.mjs, @installation-modules/mongodb/credentials.mjs); one lease only
// serializes them if they all take the same one. Module code reads it as `ß.CONFIG_LOCK`
// (published by @boilerplate/thread.mjs).
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

function lockError(message, code) {
    return Object.assign(new Error(message), { code });
}

export async function migrationLock(root, operation) {
    const legacy = path.join(root, ".config-migration.lock");
    if (fs.lstatSync(legacy, { throwIfNoEntry: false })) {
        throw lockError("Legacy migration lock present; stop old migrators and inspect " + legacy, "CONFIG_LEGACY_LOCK");
    }
    const file = path.join(root, ".config-migration.flock");
    // Never unlink this inode: replacing it would allow two independent leases.
    const fd = fs.openSync(file, fs.constants.O_CREAT | fs.constants.O_RDWR | fs.constants.O_NOFOLLOW, 0o600);
    let child;
    try {
        fs.fchmodSync(fd, 0o600);
        // The holder is sh, not a second node: node's ~0.2 s cold start was paid on every lease, and every config
        // load takes one. flock execs it (--no-fork) with the lock fd inherited, so the lease lives exactly as long
        // as the holder; `exec cat` keeps it on our stdin pipe, which closes on stdin.end(), exit or SIGKILL.
        // cat exits 0 on EOF, so a released lease still closes with code 0 (a `read` builtin would exit 1 = busy).
        child = spawn("flock", ["--exclusive", "--timeout", "5", "--no-fork", "/proc/self/fd/3", "sh", "-c", "echo locked; exec cat >/dev/null"], {
            stdio: ["pipe", "pipe", "ignore", fd],
        });
    } finally { fs.closeSync(fd); }
    // Catch early even while the acquisition promise is being awaited.
    const completion = new Promise((resolve, reject) => {
        child.once("error", () => reject(lockError("Cannot start config migration flock", "CONFIG_LOCK_START")));
        child.once("close", (code) => code === 0 ? resolve() : reject(lockError("Config migration lock unavailable or busy", "CONFIG_LOCK_BUSY")));
    });
    void completion.catch(() => {});
    child.stdin.on("error", () => {}); // EPIPE if acquisition fails before release.
    try {
        await new Promise((resolve, reject) => {
            child.stdout.once("data", () => resolve());
            completion.then(() => reject(lockError("Config migration lock exited before acquisition", "CONFIG_LOCK_START")), reject);
        });
        return await operation();
    } finally {
        child.stdin.end();
        await completion;
    }
}

export function privateDirectory(root) {
    fs.mkdirSync(root, { recursive: true, mode: 0o700 });
    if (!fs.lstatSync(root).isDirectory()) throw new Error("Expected private directory: " + root);
    fs.chmodSync(root, 0o700);
}

export async function withConfigLock(root, operation) {
    privateDirectory(root);
    return await migrationLock(root, operation);
}

// A test that runs module code in a child process with no ß hands this over and imports it there.
export const MODULE_URL = import.meta.url;
