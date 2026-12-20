// @DOC Authoritative registration of the processes a master owns: the master records each forked thread — pid plus the kernel start time from /proc, which defeats PID reuse — in <processes>/owned/<pid>.json the moment fork() returns, and removes it on exit. The launcher (core/shutdown-runtime.sh) reads this registry, alongside each master's process group, so a thread orphaned by a master that forked and died between two polls is still owned, and a stale entry whose pid now belongs to another process is ignored.
import fs from "node:fs";
import path from "node:path";

// Field 22 of /proc/<pid>/stat (start time in clock ticks since boot). The comm
// field may contain spaces and parentheses, so parse after the LAST ')'.
//
// THREE STATES, never two: a process is "alive" (its stat is readable and well
// formed, start time known), "dead" (the kernel says there is no such process:
// ENOENT/ESRCH), or "unknown" (the stat could not be read — EACCES/EPERM/EIO —
// or could not be parsed). Unknown is NOT dead: whoever decides on a takeover
// from a process must refuse on unknown. `read` is injectable for regressions.
export function processIdentity(pid, { read = (file) => fs.readFileSync(file, "utf8") } = {}) {
    if (!Number.isInteger(pid) || pid <= 0) return { state: "unknown", reason: "invalid pid" };
    let stat;
    try {
        stat = read("/proc/" + pid + "/stat");
    } catch (e) {
        if (e?.code === "ENOENT" || e?.code === "ESRCH") return { state: "dead" };
        return { state: "unknown", reason: e?.code || e?.message || "read failed" };
    }
    if (typeof stat !== "string") return { state: "unknown", reason: "malformed stat" };
    const close = stat.lastIndexOf(")");
    if (close < 0) return { state: "unknown", reason: "malformed stat" };
    const rest = stat.slice(close + 2).split(" ");
    const value = Number(rest[19]);
    if (!Number.isInteger(value) || value < 0 || rest.length < 20) return { state: "unknown", reason: "malformed stat" };
    return { state: "alive", starttime: value };
}

// Start time or null — null for ANY failure; callers that must tell dead from
// unknown use processIdentity().
export function readStartTime(pid) {
    const identity = processIdentity(pid);
    return identity.state === "alive" ? identity.starttime : null;
}

export function registryDirectory(processesDirectory) {
    return path.join(processesDirectory, "owned");
}

export function registerChild({ processesDirectory, master, thread, pid }) {
    const directory = registryDirectory(processesDirectory);
    fs.mkdirSync(directory, { recursive: true });
    const starttime = readStartTime(pid);
    const file = path.join(directory, pid + ".json");
    const temporary = file + "." + process.pid + ".tmp";
    fs.writeFileSync(temporary, JSON.stringify({ pid, starttime, master, thread, since: new Date().toISOString() }) + "\n");
    fs.renameSync(temporary, file);
    return file;
}

export function unregisterChild({ processesDirectory, pid }) {
    try { fs.unlinkSync(path.join(registryDirectory(processesDirectory), pid + ".json")); } catch { /* already gone */ }
}
