// @DOC The stored manual: where a full production release publishes /manual-<lang>.html and how the servers hooks find it.
import { randomBytes } from "node:crypto";
import { accessSync, constants, statSync, promises as fs } from "node:fs";
import path from "node:path";

// Decision: the manual is instance state under runtime/, not a release artefact. Only a full production release
// builds it (deploy-release.sh runs the worker's `build-manual` CLI command, hooks@worker/clicmd.build-manual.mjs);
// restarts, quick deploys, stage releases and development runs neither write nor remove it, so after a quick deploy the
// routes keep serving the manual of the last full release.
export function manualDirectory() {
    return path.join(ß.RUNTIME.documentation, "manual");
}

export function manualFile(directory, lang) {
    return path.join(directory, "manual-" + lang + ".html");
}

// A cheap existence check for the navigation link, the search hits and the route: a stat and an access check, never an
// extraction. Only a readable regular file counts, the same rule the route serves by; anything else at the path (a
// directory, a symlink loop, a file this process cannot read) or any error is no stored manual.
export function hasManual(directory, lang) {
    const file = manualFile(directory, lang);
    try {
        if (statSync(file, { throwIfNoEntry: false })?.isFile() !== true) return false;
        accessSync(file, constants.R_OK);
        return true;
    } catch {
        return false;
    }
}

// Writes one language: the HTML goes into a temporary file of this process's own in the same directory, created
// exclusively (wx; on EEXIST another name is tried), and is renamed over manual-<lang>.html only once complete, so a
// reader sees the old file or the new one, never part of one. A temporary path counts as this process's only after its
// exclusive create succeeded, and only such a path is ever removed. Pitfall: a killed build leaves its temporary file.
async function publish(file, html, io) {
    let temporary = null;
    for (let attempt = 0; temporary === null; attempt++) {
        const candidate = path.join(path.dirname(file), "." + path.basename(file) + "." + process.pid + "-" + randomBytes(6).toString("hex") + ".tmp");
        try {
            const handle = await io.open(candidate, "wx");
            temporary = candidate;
            try {
                await handle.writeFile(html, "utf8");
            } finally {
                await handle.close();
            }
        } catch (error) {
            if (temporary === null && error.code === "EEXIST" && attempt < 8) continue;
            if (temporary !== null) await fs.rm(temporary, { force: true }).catch(() => {});
            throw error;
        }
    }
    try {
        await io.rename(temporary, file);
    } catch (error) {
        await fs.rm(temporary, { force: true }).catch(() => {});
        throw error;
    }
}

// Builds and publishes every language, one at a time: a failure leaves that language's stored file as it was and does
// not stop the others, so after a failure some languages may be new and others old (accepted; the CLI says so).
// `extract(lang)` resolves to the HTML; `io` is { open, rename } of node:fs except in the selftests that inject failures.
// Results and failures are values, never thrown.
export async function writeManuals({ directory, languages, extract, io = {} }) {
    const ops = { open: fs.open, rename: fs.rename, ...io };
    const built = [];
    const failed = [];
    try {
        await fs.mkdir(directory, { recursive: true });
    } catch (error) {
        return { built, failed: languages.map((lang) => ({ lang, error })) };
    }
    for (const lang of languages) {
        try {
            const html = await extract(lang);
            if (typeof html !== "string" || !html) throw new Error("the extraction returned no HTML");
            const file = manualFile(directory, lang);
            await publish(file, html, ops);
            built.push({ lang, file, bytes: Buffer.byteLength(html) });
        } catch (error) {
            failed.push({ lang, error });
        }
    }
    return { built, failed };
}
