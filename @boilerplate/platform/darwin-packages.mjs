// @DOC Some Linux-captured npm locks declare optional Darwin binaries but omit their package records.
// Install only those exact missing records in a disposable tree under the caller's mutation lease.
import fs from "node:fs";
import path from "node:path";

const pins = JSON.parse(fs.readFileSync(new URL("./darwin-packages.json", import.meta.url), "utf8"));

export function nativePackages(lock, arch) {
    if (!["x64", "arm64"].includes(arch)) throw new Error("Unsupported Darwin architecture " + arch);
    const entries = {};
    for (const entry of Object.values(lock.packages)) {
        if (entry.dev || (entry.os && !entry.os.includes("darwin")) || (entry.cpu && !entry.cpu.includes(arch))) continue;
        for (const [name, version] of Object.entries(entry.optionalDependencies || {})) {
            const key = "node_modules/" + name;
            if (!name.endsWith("-darwin-" + arch) || lock.packages[key]) continue;
            const pin = pins[name + "@" + version];
            if (!pin || pin.version !== version || !pin.cpu.includes(arch) || !pin.os.includes("darwin") || !pin.integrity?.startsWith("sha512-")) throw new Error("Missing Darwin pin for " + name + "@" + version);
            if (entries[key] && entries[key].version !== version) throw new Error("Conflicting Darwin versions of " + name);
            entries[key] = pin;
        }
    }
    return entries;
}

export function verifyNativePackages(cwd, entries) {
    for (const [key, pin] of Object.entries(entries)) {
        const file = path.join(cwd, key, "package.json");
        if (!fs.existsSync(file) || JSON.parse(fs.readFileSync(file, "utf8")).version !== pin.version) throw new Error("Missing Darwin package " + key + "@" + pin.version);
    }
}

// node-pty 1.1.0 publishes its Darwin helper without the executable bit, so every spawn fails with "posix_spawnp failed".
export function restoreHelperMode(cwd, arch = process.arch) {
    const helper = path.join(cwd, "node_modules/node-pty/prebuilds/darwin-" + arch, "spawn-helper");
    if (fs.existsSync(helper)) fs.chmodSync(helper, 0o755);
}

export async function installNativePackages(root, cwd, lock, npm, arch = process.arch) {
    restoreHelperMode(cwd, arch);
    const entries = nativePackages(lock, arch);
    if (!Object.keys(entries).length) return;
    if (Object.keys(entries).every((key) => fs.existsSync(path.join(cwd, key, "package.json")))) return verifyNativePackages(cwd, entries);
    const temporary = path.join(root, "runtime/temporary");
    fs.mkdirSync(temporary, { recursive: true });
    const scratch = fs.mkdtempSync(path.join(temporary, "darwin-npm-"));
    try {
        const dependencies = Object.fromEntries(Object.entries(entries).map(([key, pin]) => [key.slice("node_modules/".length), pin.version]));
        const manifest = { name: "boilerplate-darwin", version: "1.0.0", private: true, dependencies };
        fs.writeFileSync(path.join(scratch, "package.json"), JSON.stringify(manifest));
        fs.writeFileSync(path.join(scratch, "package-lock.json"), JSON.stringify({ lockfileVersion: 3, packages: { "": manifest, ...entries } }));
        const result = await npm(["ci", "--ignore-scripts", "--no-audit", "--fund=false"], scratch);
        if (!result.ok) throw new Error("Darwin npm ci failed: " + result.stderr.slice(-500));
        verifyNativePackages(scratch, entries);
        for (const key of Object.keys(entries)) {
            const target = path.join(cwd, key);
            if (fs.existsSync(target)) continue;
            fs.mkdirSync(path.dirname(target), { recursive: true });
            fs.cpSync(path.join(scratch, key), target, { recursive: true, force: false, errorOnExist: true });
        }
        verifyNativePackages(cwd, entries);
    } finally {
        fs.rmSync(scratch, { recursive: true, force: true });
    }
}
