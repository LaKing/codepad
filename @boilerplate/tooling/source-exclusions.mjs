// @DOC The project's own source exclusions: the optional source-exclusions.txt at the project root names the trees check-mjs-syntax.mjs and eslint.config.mjs skip.
//
// Decision: the framework names no application path, so a tree of .mjs files that are not ES
// modules (an operator script stage that an eval loader runs, with a top-level `return`) is declared
// by the repository that owns it, in its own root file, like module-dirs.allow.txt. The framework
// checkout has none; an application root may have one, owned and reviewed in the application's Git.
//
// Format: one "<path> <reason>" per line, `#` comments and blank lines ignored. <path> is relative to
// the project root, a directory (trailing "/" optional) or a single file; it may not be absolute or
// climb with "..". A reason is required, so a line explains itself where it is read.

import fs from "node:fs";
import path from "node:path";

export const SOURCE_EXCLUSIONS_FILE = "source-exclusions.txt";

// → { entries: [{ path, prefix, reason, line }], errors: ["source-exclusions.txt:<line> <why>"] }.
// A missing file is no exclusion and no error; an unreadable one is an error, never a silent "none".
export function readSourceExclusions(root) {
    const file = path.join(root, SOURCE_EXCLUSIONS_FILE);
    const entries = [];
    const errors = [];
    let text;
    try {
        text = fs.readFileSync(file, "utf8");
    } catch (err) {
        if (err.code !== "ENOENT") errors.push(SOURCE_EXCLUSIONS_FILE + ":1 unreadable: " + err.message);
        return { entries, errors };
    }
    for (const [index, raw] of text.split("\n").entries()) {
        const line = raw.trim();
        if (line === "" || line.startsWith("#")) continue;
        const [entry, ...reason] = line.split(/\s+/);
        const where = SOURCE_EXCLUSIONS_FILE + ":" + (index + 1);
        const clean = entry.replace(/\/+$/, "");
        if (clean === "" || path.isAbsolute(entry) || clean.split("/").some((segment) => segment === ".." || segment === "." || segment === "")) {
            errors.push(where + " not a relative path inside the project: " + entry);
            continue;
        }
        if (reason.length === 0) {
            errors.push(where + " has no reason: " + entry);
            continue;
        }
        entries.push({ path: clean, prefix: clean + "/", reason: reason.join(" "), line: index + 1 });
    }
    return { entries, errors };
}

// Whether a root-relative, "/"-separated path is an excluded entry or lies inside one.
export function isSourceExcluded(rel, entries) {
    return entries.some((entry) => rel === entry.path || rel.startsWith(entry.prefix));
}

// ESLint flat-config `ignores` globs for the entries. With `--config`, ESLint resolves them against
// the working directory, which lint.sh sets to the project root.
export function sourceExclusionGlobs(entries) {
    return entries.flatMap((entry) => [entry.path, entry.prefix + "**"]);
}
