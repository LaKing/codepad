// @DOC Export the visible development sources for a native Mac. The destination contains no Git or instance state.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { canCopySource, exportApp } from "../platform/export-app.mjs";
import { git, worktreeEntries, zeroSeparated } from "./release-worktree.mjs";

const framework = path.resolve(fs.realpathSync(fileURLToPath(import.meta.url)), "../../..");
const roots = [".gitignore", "DEMO.mjs", "@boilerplate"];
const skipped = ["@fox-modules/fox-app/build", "@fox-modules/fox-app/version", "@fox-modules/fox-app/build-number"];

export function acceptFrameworkSource(name, tracked) {
    const parts = name.split("/");
    if (!canCopySource(parts)) return false;
    if (tracked || roots.includes(name) || name === "@boilerplate/platform/darwin-packages.json") return true;
    if (name.startsWith("@boilerplate/documentation/changelog/") && name.endsWith(".txt")) return true;
    return !parts.some((s) => s.startsWith(".")) && /\.(?:mjs|js|cjs|vue|css|scss|html|sh|c|h|md)$/.test(name);
}

function copyFramework(destination) {
    const list = fs.readFileSync(path.join(framework, "@boilerplate/tooling/framework-collections.txt"), "utf8");
    const scope = [...roots, ...list.split(/\r?\n/).map((s) => s.trim()).filter((s) => /^@[\w-]+$/.test(s))];
    const tracked = new Set(zeroSeparated(git(framework, "ls-files", "-z", "--cached", "--", ...scope)));
    let count = 0;
    for (const { parts, source, executable } of worktreeEntries(framework, scope, skipped)) {
        const name = parts.join("/");
        if (!acceptFrameworkSource(name, tracked.has(name))) continue;
        if (fs.realpathSync(source) !== path.join(framework, name)) throw new Error("Linked source in framework " + name);
        const file = path.join(destination, ...parts);
        fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
        fs.copyFileSync(source, file, fs.constants.COPYFILE_EXCL);
        fs.chmodSync(file, executable ? 0o700 : 0o600);
        count++;
    }
    const required = [
        "DEMO.mjs",
        "@boilerplate/version",
        "@boilerplate/platform/macos.sh",
        "@boilerplate/platform/darwin/install.sh",
        "@boilerplate/platform/darwin/README.md",
    ];
    for (const name of required) {
        if (!fs.statSync(path.join(destination, name), { throwIfNoEntry: false })?.isFile()) throw new Error("Missing required source " + name);
    }
    fs.symlinkSync("@boilerplate/platform", path.join(destination, "platform"));
    fs.symlinkSync("@boilerplate/version", path.join(destination, "version"));
    return count;
}

export function exportMac(destination, application) {
    const root = path.resolve(destination);
    fs.mkdirSync(root, { mode: 0o700 });
    try {
        const base = path.join(root, "v4");
        const files = copyFramework(base);
        const app = application ? exportApp(application, path.join(root, "app"), base) : undefined;
        return { files, app };
    } catch (error) {
        fs.rmSync(root, { force: true, recursive: true });
        throw error;
    }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const [target, option, application] = process.argv.slice(2);
    if (!target || target.startsWith("-") || !(process.argv.length === 3 || (process.argv.length === 5 && option === "--app" && application))) {
        throw new Error("Usage: node @boilerplate/tooling/export-macos.mjs NEW_DIRECTORY [--app APPLICATION_CHECKOUT]");
    }
    const { files, app } = exportMac(target, application);
    for (const name of app?.copies ?? []) process.stdout.write("Used the framework's " + name + " instead of the application's copy\n");
    process.stdout.write("Exported " + files + " framework files" + (app ? ", " + app.files + " application files and " + app.links + " relative links" : "") + "\n");
    process.stdout.write("On the Mac, run from v4: ./platform/darwin/install.sh" + (app ? " --app ../app" : "") + "\n");
}
