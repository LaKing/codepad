// @DOC Make a fresh native application tree from a Git checkout, including a flattened release. Never copy instance state.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { linkProject } from "./link.mjs";

const meta = ["deployment-scope.json", "macos-checks.txt", "source-exclusions.txt", "module-dirs.allow.txt", "read-scope.allow.txt", "raw-driver-access.allow.txt", "version"];
const frontend = ["frontend/package.json", "frontend/package-lock.json"];
const privatePart = /^(?:\.git|\.env(?:\..*)?|\.npmrc|node_modules|datastore|secrets|runtime)$/;

export function canCopySource(parts) {
    return parts.every((part) => part && part !== "." && part !== ".." && !privatePart.test(part)) &&
        !/\.(?:pem|pfx|p12|key|crt|node|dylib|so(?:\.\d+)*)$/i.test(parts.at(-1));
}

// Modified tracked modules can import new siblings before a checkpoint. Only add visible source files to the tracked inventory.
export function newSource(relative, collections) {
    if (relative === "macos-checks.txt") return true;
    const parts = relative.split("/");
    if (!collections.includes(parts[0]) || !canCopySource(parts) || parts.some((s) => s.startsWith("."))) return false;
    return /\.(?:mjs|js|cjs|vue|css|scss|html)$/.test(relative);
}

export function exportApp(source, destination, framework) {
    const root = fs.realpathSync(source);
    const target = path.join(fs.realpathSync(path.dirname(path.resolve(destination))), path.basename(path.resolve(destination)));
    if (target.startsWith(root + path.sep) || fs.lstatSync(target, { throwIfNoEntry: false })) throw new Error("Use a new sibling directory for the export");
    const scope = path.join(root, "deployment-scope.json");
    if (!fs.lstatSync(scope).isFile()) throw new Error("Expected an application deployment scope");
    const { applicationCollections, applicationFiles } = JSON.parse(fs.readFileSync(scope, "utf8"));
    if (!Array.isArray(applicationCollections) || !applicationCollections.every((name) => typeof name === "string" && /^@?[\w-]+-modules$/.test(name))) throw new Error("Invalid application collections");
    const entries = Array.isArray(applicationFiles) ? applicationFiles.filter((name) => typeof name === "string" && /^[\w-]+\.mjs$/.test(name)) : [];
    if (entries.length !== 1) throw new Error("Expected one starter in applicationFiles");
    const direct = new Set([...entries, ...meta, ...frontend]);
    const list = (...flags) => {
        const args = ["--literal-pathspecs", "ls-files", "-z", ...flags, "--", ...direct, ...applicationCollections];
        return execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 }).split("\0").filter(Boolean);
    };
    const tracked = list("--cached");
    const extra = list("--others", "--exclude-standard").filter((file) => newSource(file, applicationCollections));
    const files = [...new Set([...tracked, ...extra])];
    const folders = new Set();
    for (const relative of files) {
        const parts = relative.split("/");
        if ((!direct.has(relative) && !applicationCollections.includes(parts[0])) || !canCopySource(parts)) {
            throw new Error("Excluded application path " + relative);
        }
        let folder = root;
        for (const part of parts.slice(0, -1)) {
            folder = path.join(folder, part);
            if (!folders.has(folder) && !fs.lstatSync(folder).isDirectory()) throw new Error("Refusing linked folder " + folder);
            folders.add(folder);
        }
        if (!fs.lstatSync(path.join(root, relative)).isFile()) throw new Error("Expected a regular source file " + relative);
    }
    if (!tracked.includes("deployment-scope.json") || !tracked.includes(entries[0])) throw new Error("Scope and entry must be tracked");
    fs.mkdirSync(target, { mode: 0o700 });
    try {
        for (const relative of files) {
            const file = path.join(target, relative);
            fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
            fs.copyFileSync(path.join(root, relative), file, fs.constants.COPYFILE_EXCL);
        }
        return { files: files.length, extra: extra.length, links: linkProject(target, { apply: true, framework }).length };
    } catch (error) {
        fs.rmSync(target, { recursive: true, force: true });
        throw error;
    }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
    if (process.argv.length !== 4) throw new Error("Usage: export-app.mjs <application checkout> <new directory>");
    const { files, extra, links } = exportApp(process.argv[2], process.argv[3]);
    process.stdout.write("Exported " + files + " application files (including " + extra + " new source files) and linked " + links + " framework collections\n");
}
