// @DOC Bounded, disk-space-checked heap snapshots; stream failures remove partial files and are reported.
import { promises as fs, createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { getHeapSnapshot } from "node:v8";
import { randomUUID } from "node:crypto";
import path from "node:path";

let pending = false;
export async function writeHeapSnapshot(directory, makeSnapshot = getHeapSnapshot, requiredBytes = Math.max(1073741824, process.memoryUsage().rss * 2)) {
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    const existing = (await fs.readdir(directory)).filter((name) => name.endsWith(".heapsnapshot"));
    if (existing.length >= 2) return false;
    const space = await fs.statfs(directory);
    if (space.bavail * space.bsize < requiredBytes) return false;
    const target = path.join(directory, randomUUID()+".heapsnapshot");
    try {
        await pipeline(makeSnapshot(), createWriteStream(target, { flags: "wx", mode: 0o600 }));
        return target;
    } catch (error) {
        await fs.rm(target, { force: true });
        throw error;
    }
}

export default async function createHeapSnapshot() {
    if (pending) return false;
    pending = true;
    try {
        const result = await writeHeapSnapshot(path.join(ß.BPLOG, "heap-snapshots"));
        if (result) ß.ntc("Heap snapshot saved", result);
        return result;
    } catch {
        ß.err("Heap snapshot failed; partial output removed");
        return false;
    } finally { pending = false; }
}
