// @DOC Reuse per-file contract analysis across quick deploys while rebuilding all cross-file indexes from the current tree.
import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { deserialize, serialize } from "node:v8";
import { fileSites } from "./contract-sites.mjs";

const digest = (data) => createHash("sha256").update(data).digest();

function signature(parser) {
    const hash = createHash("sha256").update(process.version);
    for (const file of parser.identity()) hash.update(digest(fs.readFileSync(file)));
    for (const name of ["contract-cache", "contract-sites", "data-access", "format-sites", "import-specifiers"])
        hash.update(digest(fs.readFileSync(new URL("./" + name + ".mjs", import.meta.url))));
    return hash.digest("hex");
}

function read(file, version) {
    try {
        const bytes = fs.readFileSync(file);
        const payload = bytes.subarray(32);
        if (digest(payload).equals(bytes.subarray(0, 32))) {
            const cached = deserialize(payload);
            if (cached.version === version && cached.entries instanceof Map) return cached.entries;
        }
    } catch {
        // A missing or unreadable cache costs one scan.
    }
    return new Map();
}

export function siteCache(parser, file, writable = false) {
    const scan = (rel, source) => fileSites(parser, rel, source);
    const uncached = { scan, save() {} };
    if (!file || !parser?.identity) return uncached;
    let version;
    try {
        version = signature(parser);
    } catch {
        return uncached;
    }
    const previous = read(file, version);
    const entries = new Map();
    return {
        scan(rel, source) {
            const hash = digest(source).toString("hex");
            const old = previous.get(rel);
            const result = old?.hash === hash ? old.result : scan(rel, source);
            if (writable) entries.set(rel, { hash, result });
            return result;
        },
        save() {
            if (!writable) return;
            const tmp = file + "." + randomUUID();
            try {
                fs.mkdirSync(path.dirname(file), { recursive: true });
                const payload = serialize({ version, entries });
                fs.writeFileSync(tmp, Buffer.concat([digest(payload), payload]), { flag: "wx", mode: 0o600 });
                fs.renameSync(tmp, file);
            } catch {
                // Deployment must also work on a read-only cache directory.
                fs.rm(tmp, { force: true }, () => {});
            }
        },
    };
}
