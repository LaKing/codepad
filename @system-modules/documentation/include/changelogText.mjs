// @DOC Assembles a changelog directory (changelog/<YYYY-MM-DD>/…) into one newest-first text.
import { promises as fs } from "node:fs";
import path from "node:path";

// Mechanism: a changelog is a directory of date folders. A date folder holds three kinds of names
// (@boilerplate/documentation.md "Code Style"):
//   <stamp>-<random>[-<slug>].txt   a pending entry, one change, named by @boilerplate/tooling/changelog-entry.sh;
//   <version>/<stamp>-….txt         the same entries once git_commit (@boilerplate/lib.sh) committed them under a version;
//   <version>.txt                   the layout before 2026-11-10: one file per version, newest first inside; converted
//                                   that day, still read.
// The stamp is a UTC instant (YYYYMMDDTHHMMSSZ), so entry names sort chronologically. Within a day, pending entries
// (not yet in any version) come first, then versions descending; a version folder before a legacy file of the same
// version, since folders exist only after the layout change. The whole history reads newest first that way.
const DATE_FOLDER = /^\d{4}-\d{2}-\d{2}$/;
const ENTRY_FILE = /^\d{8}T\d{6}Z-.+\.txt$/;
const LEGACY_FILE = /^(.+)\.txt$/;
const VERSION_FOLDER = /^\d+(?:\.\d+)*(?:-\d+)?$/;

/** Versions compared segment by segment as numbers ("0.4.352", an application's composed "0.4.352-1"); higher first. */
export function compareVersionsDescending(a, b) {
    const pa = a.split(/[.:-]/);
    const pb = b.split(/[.:-]/);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
        // A shorter version sorts after its longer siblings only when every shared segment is equal: "0.4.352" is older than "0.4.352-1".
        if (pa[i] === undefined) return 1;
        if (pb[i] === undefined) return -1;
        const na = Number(pa[i]);
        const nb = Number(pb[i]);
        const d = Number.isNaN(na) || Number.isNaN(nb) ? pb[i].localeCompare(pa[i]) : nb - na;
        if (d !== 0) return d;
    }
    return 0;
}

async function readDirectory(directory) {
    try {
        return await fs.readdir(directory, { withFileTypes: true });
    } catch (error) {
        if (error.code === "ENOENT") return [];
        throw error;
    }
}

const entryNamesDescending = (entries) =>
    entries
        .filter((entry) => entry.isFile() && ENTRY_FILE.test(entry.name))
        .map((entry) => entry.name)
        .sort()
        .reverse();

/**
 * The entry files of a changelog directory, newest first, as { date, version, file }; version is null for a pending
 * entry. Names outside the layout are ignored; a missing directory is empty.
 */
export async function listChangelogFiles(directory) {
    const dates = (await readDirectory(directory))
        .filter((entry) => entry.isDirectory() && DATE_FOLDER.test(entry.name))
        .map((entry) => entry.name)
        .sort()
        .reverse();
    const files = [];
    for (const date of dates) {
        const folder = path.join(directory, date);
        const names = await readDirectory(folder);
        for (const name of entryNamesDescending(names)) files.push({ date, version: null, file: path.join(folder, name) });
        const versions = [];
        for (const entry of names) {
            if (entry.isDirectory() && VERSION_FOLDER.test(entry.name)) versions.push({ version: entry.name, folder: true });
            else if (entry.isFile() && !ENTRY_FILE.test(entry.name) && LEGACY_FILE.test(entry.name)) versions.push({ version: entry.name.slice(0, -4), folder: false });
        }
        versions.sort((a, b) => compareVersionsDescending(a.version, b.version) || Number(b.folder) - Number(a.folder));
        for (const { version, folder: isFolder } of versions) {
            if (!isFolder) {
                files.push({ date, version, file: path.join(folder, version + ".txt") });
                continue;
            }
            const inner = path.join(folder, version);
            for (const name of entryNamesDescending(await readDirectory(inner))) files.push({ date, version, file: path.join(inner, name) });
        }
    }
    return files;
}

/** The whole changelog as one text, newest first, one blank line between files; "" when there is nothing to read. */
export async function readChangelog(directory) {
    const parts = [];
    for (const { file } of await listChangelogFiles(directory)) {
        const text = (await fs.readFile(file, "utf8")).replace(/\s+$/, "");
        if (text) parts.push(text);
    }
    return parts.length ? parts.join("\n\n") + "\n" : "";
}
