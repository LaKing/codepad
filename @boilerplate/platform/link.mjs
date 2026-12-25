// @DOC Link only missing framework collections declared by an application, preserving partial and existing worktrees.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { frameworkScope } from "../tooling/release-scope.mjs";

const source = path.resolve(fs.realpathSync(fileURLToPath(import.meta.url)), "../../..");
const stat = (file) => fs.lstatSync(file, { throwIfNoEntry: false });
const read = (file) => fs.readFileSync(file, "utf8");

export function linkProject(directory, { apply = false, framework = source } = {}) {
    const root = fs.realpathSync(directory);
    const base = fs.realpathSync(framework);
    if (root === base || fs.statSync(root).uid !== process.getuid()) throw new Error("Expected a separate user-owned application root");
    const scope = path.join(root, "deployment-scope.json");
    if (!stat(scope)?.isFile()) throw new Error("Missing deployment-scope.json at " + root);
    const { frameworkCollections: names, applicationFiles: files, applicationCollections: own } = JSON.parse(read(scope));
    const known = new Set(["@boilerplate", ...read(path.join(base, "@boilerplate/tooling/framework-collections.txt")).split(/\r?\n/).map((s) => s.trim()).filter((s) => s.startsWith("@"))]);
    if (!Array.isArray(names) || !names.includes("@boilerplate") || names.some((name) => !known.has(name)) || new Set(names).size !== names.length) {
        throw new Error("Invalid framework collection list in " + scope);
    }
    const entries = Array.isArray(files) ? files.filter((f) => typeof f === "string" && /^[\w-]+\.mjs$/.test(f)) : [];
    if (entries.length !== 1 || !stat(path.join(root, entries[0]))?.isFile()) throw new Error("Expected one application entry");
    if (!Array.isArray(own) || new Set(own).size !== own.length || own.some((name) => typeof name !== "string" || !/^@?[\w-]+-modules$/.test(name) || known.has(name))) {
        throw new Error("Invalid application collections");
    }
    if (own.some((name) => !stat(path.join(root, name))?.isDirectory())) throw new Error("Missing application modules");
    const missing = [];
    for (const name of names) {
        const target = path.join(base, name);
        const link = path.join(root, name);
        if (!stat(target)?.isDirectory()) throw new Error("Missing framework collection " + target);
        if (stat(link)) {
            if (name === "@boilerplate" && !stat(link).isSymbolicLink()) throw new Error("Expected a complete @boilerplate link");
            frameworkScope(root, base, [name]);
        } else missing.push({ link, target: path.relative(root, target) });
    }
    if (!apply) return missing;
    const created = [];
    try {
        for (const entry of missing) {
            fs.symlinkSync(entry.target, entry.link, "dir");
            created.push(entry);
        }
        frameworkScope(root, base, names);
    } catch (error) {
        for (const { link, target } of created.reverse()) {
            if (stat(link)?.isSymbolicLink() && fs.readlinkSync(link) === target) fs.unlinkSync(link);
        }
        throw error;
    }
    return missing;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const [option, directory] = process.argv.slice(2);
    if (!directory || !["--plan", "--apply", "--check"].includes(option)) throw new Error("Usage: link.mjs --plan|--check|--apply <app>");
    const changes = linkProject(directory, { apply: option === "--apply" });
    for (const { link, target } of changes) process.stdout.write(link + " -> " + target + "\n");
    if (option === "--check" && changes.length) throw new Error("Application has missing links");
    process.stdout.write("Framework links " + option.slice(2) + " complete (" + changes.length + ")\n");
}
