// @DOC Store tracking user activity counts - accumulates operations per user/project in memory
// Exports: note (increment counter), trigger (flush to disk as monthly log files)
import path from "node:path";
import { promises as fs } from "node:fs";

let Usage = new Map();

export default async function () {}

export function note({ username, project }) {
    if (!username) return;
    if (!project) return;
    if (!Usage.has(project)) Usage.set(project, new Map());
    if (!Usage.get(project).has(username)) Usage.get(project).set(username, 0);
    const c = Usage.get(project).get(username) || 0;
    Usage.get(project).set(username, c + 1);
}

export async function trigger(date) {
    const rootDir = path.join(ß.CWD, "userlog", "projects");
    for (const project of Usage.keys())
        for (const username of Usage.get(project).keys())
            if (Usage.get(project).get(username) > 1)
                try {
                    // `project`/`username` reach here from client-influenced state; they must never
                    // be trusted as raw path segments. Confine the target under the userlog root —
                    // path.resolve collapses "../" and honours absolute segments, so any escape is
                    // caught by the prefix check — and additionally reject any separator/traversal
                    // slug. (audit 2026-07-02 #010)
                    if (/[\\/]|\.\./.test(project) || /[\\/]|\.\./.test(username)) {
                        đ(new Error("usagelog path segment rejected"), { project, username });
                        continue;
                    }
                    const dir = path.resolve(rootDir, project, username);
                    if (dir !== rootDir && !dir.startsWith(rootDir + path.sep)) {
                        đ(new Error("usagelog path escape rejected"), { project, username });
                        continue;
                    }
                    const month = date.toISOString().split("-").slice(0, 2).join("-");
                    const usr = path.join(dir, month);
                    await fs.mkdir(dir, { recursive: true });
                    await fs.appendFile(usr, date.toISOString() + " " + Usage.get(project).get(username) + "\n");
                } catch (err) {
                    đ(err)
                }
    Usage.clear();
}
