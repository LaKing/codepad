// @DOC Store managing collaborative editing pads - tracks Pad instances per file with connected socket sessions
// Exports: getPad, leavePad, deleteFile, serverSideEdit, pushUpdatePad, updatePadContent, disconnect
import { promises as fs } from "node:fs";
import { Pad } from "../class/Pad.mjs";
import path from "node:path";
import { existsSync } from "fs";

const Pads = new Map();

export default async function () {
    return {};
}

export async function pullPads(key) {
    const entry = Pads.get(key);
    if (!entry) return;
    const version = entry.Pad.getVersion();
    for (const sid of entry.Map.keys()) {
        const socket = ß.io.sockets.sockets.get(sid);
        if (!socket) { entry.Map.delete(sid); continue; }
        const pad = entry.Map.get(sid);
        socket.emit("pad:CodemirrorPad:pullUpdate", { pad, version });
    }
}

// main access on collaborative editing
export async function getPad(pad, sid) {
    let details = this.Files.get(pad);

    if (!details) {
        if (!existsSync(pad)) {
            // create parent directories
            try {
                await fs.mkdir(path.dirname(pad), { recursive: true });
            } catch {
                this.err("Could not create directory for " + pad);
                return;
            }
            try {
                await fs.writeFile(pad, "");
            } catch (err) {
                đ(err);
                this.err("Could not create empty file for " + pad);
                return;
            }
        }

        try {
            details = await this.Files.createFile({ directory: path.dirname(pad), filename: path.basename(pad) });
        } catch (err) {
            đ(err);
            return;
        }
    }

    let key = (details || {}).realpath || pad;

    if (!Pads.has(key)) {
        const { content, err } = await this.run.read({ file: pad });
        if (err) return;

        if (!Pads.has(key))
            Pads.set(key, {
                Pad: new Pad(pad, content),
                Map: new Map(),
            });
    }

    if (sid) Pads.get(key).Map.set(sid, pad);

    return Pads.get(key).Pad;
}

// on CodemirrorPad unmounted
export async function leavePad(pad, sid) {
    let details = this.Files.get(pad);
    const key = (details || {}).realpath || pad;

    if (!Pads.has(key)) return;
    Pads.get(key).Map.delete(sid);
    if (Pads.get(key).Map.size === 0) return Pads.delete(key);
}

export async function deleteFile(pad, sid) {
    let details = this.Files.get(pad);
    const key = (details || {}).realpath || pad;

    if (!Pads.has(key)) return;

    if (Pads.get(key).Map.size === 0) return Pads.delete(key);

    const entry = Pads.get(key);
    for (const sid of entry.Map.keys()) {
        const socket = ß.io.sockets.sockets.get(sid);
        if (!socket) { entry.Map.delete(sid); continue; }
        const pad = entry.Map.get(sid);
        socket.emit("pad:CodemirrorPad:deletedFile", { pad });
    }
}

// on a detected server side edit
export async function serverSideEdit(file) {
    // Resolve the key the same way as getPad/pushUpdatePad/etc.
    let details = this.Files.get(file);
    const key = (details || {}).realpath || file;

    // If file not open in any editor, no sync needed - this is expected behavior
    if (!Pads.has(key)) return;

    const { content, err } = await this.run.read({ file });
    if (err) return;
    Pads.get(key).Pad.setContent(content);
    await pullPads(key);
}

// on collaborative editing
export async function pushUpdatePad(pad, sid) {
    // save file to disk
    let details = this.Files.get(pad);
    const key = (details || {}).realpath || pad;

    const content = Pads.get(key).Pad.getContent();
    const { err } = await this.run.write({ file: pad, content });
    if (err) return false;

    await pullPads(key);
    return true;
}

export async function updatePadContent(pad, sid, content) {
    let details = this.Files.get(pad);
    const key = (details || {}).realpath || pad;

    // Update the in-memory Pad only when the file is actually open — Pads.get(key) is undefined
    // for a closed pad and dereferencing .Pad throws before the write. The disk write below is
    // authoritative for closed pads; fan out to viewers only when open. (audit 2026-07-02 #022)
    if (Pads.has(key)) Pads.get(key).Pad.setContent(content);

    const { err } = await this.run.write({ file: pad, content });
    if (err) return false;

    if (Pads.has(key)) await pullPads(key);
}

export function disconnect(sid) {
    for (const [key, entry] of Array.from(Pads.entries())) {
        entry.Map.delete(sid);
        if (entry.Map.size === 0) Pads.delete(key);
    }
}

// Read-only query: get document content for an open pad without side effects
export function queryPad(file) {
    const entry = Pads.get(file);
    if (!entry) return null;
    const doc = entry.Pad.getDocument();
    return { version: doc.version, doc: doc.doc.toString(), sessions: entry.Map.size };
}

// Read-only query: list all open pads
export function listPads() {
    const result = {};
    for (const [key, entry] of Pads) {
        result[key] = { sessions: entry.Map.size, version: entry.Pad.getVersion() };
    }
    return result;
}
