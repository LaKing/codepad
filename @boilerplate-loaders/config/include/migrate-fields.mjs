// @DOC Move string credentials between JSON configs before loading, serialized across booting threads.
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

function configPath(root, file) {
    if (typeof file !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*\.json$/.test(file)) {
        throw new Error("Config migration requires plain JSON filenames");
    }
    return path.join(root, file);
}

function readObject(file) {
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!stat) return null;
    if (!stat.isFile()) throw new Error("Config migration requires regular files: " + path.basename(file));
    fs.chmodSync(file, 0o600);
    let value;
    try { value = JSON.parse(fs.readFileSync(file, "utf8")); }
    catch { throw new Error("Invalid JSON in " + path.basename(file)); }
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
        throw new Error("Expected JSON object in " + path.basename(file));
    }
    return value;
}

function writeObject(file, value) {
    const tmp = file + "." + randomUUID() + ".tmp";
    try {
        fs.writeFileSync(tmp, JSON.stringify(value, null, 4) + "\n", { mode: 0o600, flag: "wx" });
        fs.renameSync(tmp, file);
    } finally {
        fs.rmSync(tmp, { force: true });
    }
}

// The directory lease is core's (core/config-lock.mjs), shared with the standalone credential tools,
// and read at call time through ß.CONFIG_LOCK. A child process with no ß installs it there first.
export const privateDirectory = (root) => ß.CONFIG_LOCK.privateDirectory(root);
export const withConfigLock = (root, operation) => ß.CONFIG_LOCK.withConfigLock(root, operation);

// Published as the config loader's migrateFieldsURL: a selftest's child process imports this file from it.
export const MODULE_URL = import.meta.url;

export async function migrateFields(root, targetFile, { from, keys }, targetRoot = root) {
    const target = configPath(targetRoot, targetFile);
    const source = configPath(root, from);
    if (source === target || !Array.isArray(keys) || keys.length === 0 || keys.some((key) => typeof key !== "string" || !/^[a-zA-Z][a-zA-Z0-9_]*$/.test(key))) {
        throw new Error("Invalid config migration fields");
    }
    privateDirectory(targetRoot);
    return withConfigLock(root, () => {
        const before = readObject(source);
        const existing = readObject(target);
        const credentials = existing || Object.fromEntries(keys.map((key) => [key, ""]));
        const fields = keys.filter((key) => before && Object.hasOwn(before, key));
        // Validate the entire operation before changing either file. Never print values.
        for (const key of keys) {
            for (const object of [before, credentials]) {
                if (object && Object.hasOwn(object, key) && typeof object[key] !== "string") {
                    throw new Error("Config credential must be a string: " + key);
                }
            }
            if (before?.[key] && credentials[key] && before[key] !== credentials[key]) {
                throw new Error("Conflicting credential " + key + " in " + from + " and " + targetFile);
            }
        }
        let changed = !existing;
        for (const key of fields) {
            if (before[key] && !credentials[key]) { credentials[key] = before[key]; changed = true; }
            delete before[key];
        }
        // Commit credentials FIRST. If interrupted, a retry sees matching values
        // and safely finishes removal from settings. Missing keys stay disabled.
        if (changed) writeObject(target, credentials);
        if (fields.length) writeObject(source, before);
        return fields.length;
    });
}

