// @DOC Linux process identity and Unix socket capacity. A start time is only comparable on the same host and boot.
import fs from "node:fs";

export const socketBytes = 107;
export const defaultListenerHost = "0.0.0.0";

const descriptorPath = (fd) => "/proc/self/fd/" + fd;
const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
export const descriptors = Object.freeze({
    openedPath: (fd) => fs.promises.readlink(descriptorPath(fd)),
    names: (fd) => fs.promises.readdir(descriptorPath(fd)),
    async openChild(fd, name) {
        if (typeof name !== "string" || !name || name === "." || name === ".." || name.includes("/") || name.includes("\0")) throw new Error("Expected one entry name");
        return fs.promises.open(descriptorPath(fd) + "/" + name, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
    },
});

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
