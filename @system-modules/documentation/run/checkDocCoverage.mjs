// @DOC Reports .mjs files missing a leading @DOC comment (checked in the first 3 lines).
// Excludes node_modules and documents/ seed directories (seeds are data — the directory
// name and content are their documentation). Feeds the doc health report on the doctag thread.
// The rule is the named exports: @boilerplate/tooling/check-doc-coverage.mjs imports
// uncoveredFiles to fail offline on the same files this report lists, so the two cannot drift apart.
import { promises as fs } from "node:fs";
import path from "node:path";

const HEAD_LINES = 3;

// True when the first 3 lines open with comments (after an optional shebang and whitespace) and
// one of those leading comments holds "@DOC". "@DOC" in code, or in a comment after code, does
// not count: `export const tag = "@DOC";` is not documentation. A block comment still open at the
// line limit counts up to there.
export function hasLeadingDoc(text) {
    const head = text.split("\n").slice(0, HEAD_LINES).join("\n");
    let i = head.startsWith("#!") ? head.indexOf("\n") + 1 || head.length : 0;
    while (i < head.length) {
        if (/\s/.test(head[i])) {
            i++;
            continue;
        }
        let end;
        if (head.startsWith("//", i)) end = head.indexOf("\n", i);
        else if (head.startsWith("/*", i)) end = head.indexOf("*/", i + 2) + 2;
        else return false;
        if (end < i + 2) end = head.length;
        if (head.slice(i, end).includes("@DOC")) return true;
        i = end;
    }
    return false;
}

// Every .mjs under base, those without a leading @DOC (missing), and every directory or file that
// could not be read (unreadable, "<path>: <code>"); all absolute paths, sorted. An unreadable path
// is reported, never skipped: a scan that could not see a file cannot vouch for it.
export async function uncoveredFiles(base) {
    const files = [];
    const unreadable = [];
    async function walk(dir) {
        let dirents;
        try {
            dirents = await fs.readdir(dir, { withFileTypes: true });
        } catch (error) {
            unreadable.push(dir + ": " + (error.code ?? error.message));
            return;
        }
        for (const d of dirents) {
            if (d.name === "node_modules" || d.name === "documents") continue;
            const p = path.join(dir, d.name);
            if (d.isDirectory()) await walk(p);
            else if (d.name.endsWith(".mjs")) files.push(p);
        }
    }

    await walk(base);
    const missing = [];
    for (const file of files) {
        try {
            if (!hasLeadingDoc(await fs.readFile(file, "utf8"))) missing.push(file);
        } catch (error) {
            unreadable.push(file + ": " + (error.code ?? error.message));
        }
    }
    return { total: files.length, missing: missing.sort(), unreadable: unreadable.sort() };
}

export default async function () {
    const missing = [];
    const unreadable = [];
    let total = 0;

    for (const module of ß.ModuleManager.listModules()) {
        const context = ß.ModuleManager.getModuleContext(module);
        const found = await uncoveredFiles(path.join(context.repository, context.collection, module));
        total += found.total;
        for (const file of found.missing) missing.push(path.relative(ß.CWD, file));
        for (const entry of found.unreadable) unreadable.push(path.relative(ß.CWD, entry));
    }

    missing.sort();
    unreadable.sort();
    return { total, covered: total - missing.length, missing, unreadable };
}
