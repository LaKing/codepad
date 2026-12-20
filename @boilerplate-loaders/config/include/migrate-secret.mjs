// @DOC Adopt an existing secret file into the private directory without regenerating identity or replacing conflicts.
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { privateDirectory, withConfigLock } from "./migrate-fields.mjs";

function read(file) {
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!stat) return null;
    if (!stat.isFile()) throw new Error("Secret migration requires a regular file: " + path.basename(file));
    fs.chmodSync(file, 0o600);
    return fs.readFileSync(file);
}

function value(bytes, file) {
    if (!file.endsWith(".json")) return bytes.toString("utf8").trim();
    try { return JSON.parse(bytes.toString("utf8")); }
    catch { throw new Error("Invalid secret JSON: " + file); }
}

function empty(item) {
    return item === "" || (item && typeof item === "object" && !Array.isArray(item) && Object.values(item).every((v) => v === ""));
}

export async function migrateSecret(configRoot, secretsRoot, file) {
    if (typeof file !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(file)) throw new Error("Secret requires a plain filename");
    if (path.resolve(configRoot) === path.resolve(secretsRoot)) throw new Error("Config and secrets directories must differ");
    privateDirectory(secretsRoot);
    return withConfigLock(configRoot, () => {
        const source = path.join(configRoot, file);
        const target = path.join(secretsRoot, file);
        const before = read(source);
        const existing = read(target);
        if (!before) return;
        const oldValue = value(before, file);
        const newValue = existing ? value(existing, file) : undefined;
        if (existing && !empty(newValue)) {
            if (!isDeepStrictEqual(oldValue, newValue) && !empty(oldValue)) {
                throw new Error("Conflicting secret files: " + file);
            }
        } else {
            const temporary = target + "." + randomUUID() + ".tmp";
            try {
                fs.writeFileSync(temporary, before, { flag: "wx", mode: 0o600 });
                fs.renameSync(temporary, target);
            } finally { fs.rmSync(temporary, { force: true }); }
        }
        // Destination exists before the original is removed; an interrupted
        // copy can be retried and compared without losing the secret.
        fs.unlinkSync(source);
    });
}
