// @DOC Authoritative registration of the processes a master owns: the master records each forked thread — pid plus the platform start time, which defeats PID reuse — in <processes>/owned/<pid>.json the moment fork() returns, and removes it on exit. The launcher (core/shutdown-runtime.sh) reads this registry, alongside each master's process group, so a thread orphaned by a master that forked and died between two polls is still owned, and a stale entry whose pid now belongs to another process is ignored.
import fs from "node:fs";
import path from "node:path";

import { processIdentity } from "../platform/index.mjs";
export { processIdentity };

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
