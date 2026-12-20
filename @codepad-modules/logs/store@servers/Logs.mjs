// @DOC Streams project logs, following symlink rotation and falling back to legacy log paths.
/* global ß, đ */
import path from "node:path";
import fs from "node:fs";

const logsMap = new Map();

function candidates(root) {
    const configured = ß.PROJECTLOG().replace(/^\/+/, "");
    const names = configured === "project.log" || configured === "var/project.log"
        ? ["project.log", "var/project.log"] : [configured];
    return names.map((name) => path.resolve(root, name));
}

export async function update({ project }) {
    const entry = logsMap.get(project);
    if (!entry || !ß.io) return;
    const sockets = await ß.io.fetchSockets();
    for (const socket of sockets) {
        if (socket.data.project === project) socket.emit("logs:store:update", { [project]: entry.log });
    }
}

async function refreshEntry(self, project, entry) {
    if (entry.refreshing) {
        entry.pending = true;
        return entry.refreshing;
    }
    entry.refreshing = (async () => {
        do {
            entry.pending = false;
            let logfile = entry.paths[0];
            for (const candidate of entry.paths) {
                try {
                    if (!(await fs.promises.stat(candidate)).isFile()) continue;
                    logfile = candidate;
                    break;
                } catch (error) {
                    if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
                }
            }
            const { content } = await self.run.tail({ filePath: logfile });
            if (logsMap.get(project) !== entry) return;
            entry.logfile = logfile;
            if (entry.log !== content) {
                entry.log = content;
                await update.call(self, { project });
            }
        } while (entry.pending);
    })();
    try {
        await entry.refreshing;
    } finally {
        entry.refreshing = null;
    }
}

export function remove({ project }) {
    const entry = logsMap.get(project);
    if (!entry) return;
    for (const [file, listener] of entry.watchers) fs.unwatchFile(file, listener);
    logsMap.delete(project);
}

export async function add({ project, root }) {
    remove({ project });
    const entry = { paths: candidates(root), log: "", watchers: [], refreshing: null, pending: false };
    logsMap.set(project, entry);
    // Stat the path, rather than watching its current inode: this follows every
    // symlink component (including runtime/log/current) and survives replacement.
    // Watch absent candidates too, so legacy projects switch when project.log appears.
    for (const file of entry.paths) {
        const listener = () => { refreshEntry(this, project, entry).catch((error) => đ(error)); };
        fs.watchFile(file, { persistent: false, interval: 1000 }, listener);
        entry.watchers.push([file, listener]);
    }
    await refreshEntry(this, project, entry);
}

export async function tail({ filePath }) {
    return this.run.tail({ filePath });
}

export async function refresh({ project }) {
    const entry = logsMap.get(project);
    if (entry) await refreshEntry(this, project, entry);
}

export async function refreshAll() {
    for (const project of logsMap.keys()) await refresh.call(this, { project });
}

export async function fired(events) {
    const { project, directory, filename } = Object.values(events)[0];
    const entry = logsMap.get(project);
    if (entry?.paths.includes(path.join(directory, filename || ""))) await refresh.call(this, { project });
}

export default async function ({ project }) {
    return { [project]: logsMap.get(project)?.log };
}
