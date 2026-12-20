// @DOC Project-owned runtime paths and immutable startup/thread-attempt log directories.
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

export function runtimePaths(project = process.cwd()) {
    const cwd = fs.realpathSync(project);
    if (!fs.statSync(path.join(cwd, "@boilerplate/version")).isFile()) throw new Error("Not a Boilerplate project: " + cwd);
    if (/[\r\n]/.test(cwd)) throw new Error("Project paths cannot contain newlines");
    const root = path.join(cwd, "runtime");
    return Object.freeze({ cwd, root, ...Object.fromEntries(
        ["index", "log", "cert", "processes", "temporary", "documentation", "reports", "vue", "mongodb"].map((name) => [name, path.join(root, name === "documentation" ? "application-documentation" : name)]),
    ), frameworkDocumentation: path.join(root, "framework-documentation") });
}

// Framework-authored docs are shared source; only this runtime entry is a link.
export function linkFrameworkDocumentation(paths) {
    const source = path.join(paths.cwd, "@boilerplate", "documentation");
    if (!fs.existsSync(source)) return;
    const target = fs.realpathSync(source);
    if (!fs.statSync(target).isDirectory()) throw new Error("Framework documentation source is not a directory: " + source);
    fs.mkdirSync(paths.root, { recursive: true });
    if (fs.realpathSync(paths.root) !== paths.root) throw new Error("Runtime directory must be project-local: " + paths.root);
    try {
        fs.symlinkSync(path.relative(paths.root, source), paths.frameworkDocumentation, "dir");
    } catch (error) {
        if (error.code !== "EEXIST") throw error;
        if (!fs.lstatSync(paths.frameworkDocumentation).isSymbolicLink() || fs.realpathSync(paths.frameworkDocumentation) !== target) {
            throw new Error("Framework documentation destination conflict: " + paths.frameworkDocumentation, { cause: error });
        }
    }
}

// The public log name stays fixed; only runtime/log/current changes at startup.
export function linkProjectLog(paths) {
    const destination = path.join(paths.cwd, "project.log");
    const target = "runtime/log/current/project.log";
    try {
        fs.symlinkSync(target, destination);
    } catch (error) {
        if (error.code !== "EEXIST") throw error;
        if (!fs.lstatSync(destination).isSymbolicLink() || fs.readlinkSync(destination) !== target) {
            throw new Error("Project log destination conflict: " + destination, { cause: error });
        }
    }
}

export function createRuntime(paths) {
    for (const [legacy, destination] of [["index", "index"], ["cert", "cert"], ["var/vue", "vue"], ["var/documentation", "documentation"], ["runtime/documentation", "documentation"]]) {
        if (fs.existsSync(path.join(paths.cwd, legacy)) && !fs.existsSync(paths[destination])) {
            throw new Error("Legacy " + legacy + " needs adoption; stop this project and run bash @boilerplate/tooling/migrate-runtime.sh --apply " + paths.cwd);
        }
    }
    for (const name of ["root", "index", "log", "processes", "temporary", "documentation", "reports", "vue", "mongodb"]) {
        if (fs.existsSync(paths[name]) && fs.realpathSync(paths[name]) !== paths[name]) throw new Error("Runtime directory must be project-local: " + paths[name]);
    }
    for (const name of ["root", "index", "log", "processes", "temporary", "documentation", "reports", "vue", "mongodb"]) {
        fs.mkdirSync(paths[name], { recursive: true });
        if (fs.realpathSync(paths[name]) !== paths[name]) throw new Error("Runtime directory must be project-local: " + paths[name]);
    }
    linkFrameworkDocumentation(paths);
    linkProjectLog(paths);
    for (const name of ["cli", "sockets", "mongodb"]) fs.mkdirSync(path.join(paths.processes, name), { recursive: true });
}

export function currentRun(paths) {
    const directory = fs.realpathSync(path.join(paths.log, "current"));
    if (path.dirname(directory) !== paths.log) throw new Error("Run log is outside this project: " + directory);
    return directory;
}

export function requireRun(paths, directory) {
    const resolved = fs.realpathSync(directory);
    if (path.dirname(resolved) !== paths.log) throw new Error("Run log is outside this project: " + directory);
    return resolved;
}

export function startRun(paths) {
    createRuntime(paths);
    const started = new Date().toISOString();
    const id = started.replaceAll(":", "-") + "-" + randomUUID().slice(0, 8);
    const directory = path.join(paths.log, id);
    fs.mkdirSync(directory, { mode: 0o700 });
    fs.mkdirSync(path.join(directory, "threads"));
    fs.mkdirSync(path.join(directory, "diagnostics"));
    fs.writeFileSync(path.join(directory, "startup.json"), JSON.stringify({ id, started, project: paths.cwd, launcher: process.pid }, null, 2) + "\n");
    fs.writeFileSync(path.join(directory, "project.log"), "", { flag: "wx", mode: 0o600 });
    const pointer = path.join(paths.log, ".current-" + randomUUID());
    fs.symlinkSync(id, pointer);
    fs.renameSync(pointer, path.join(paths.log, "current"));
    return directory;
}

// A run directory's name is its start time (startRun): `<ISO UTC with ':' → '-'>-<8 hex>`.
const RUN_NAME = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})(\.\d{3})Z-[0-9a-f]{8}$/;

// Removes the dated run directories that started before `before` (the privacy notice's retention). Each run is
// aged by its OWN start time. Never removed: the run `current` resolves to, every `keep` path, and anything that
// is not a real directory named like a run (`launcher.log`, `legacy/`, `mongodb-legacy/`, the `current` link);
// the two legacy archives are pruneLegacyLogs' job. An unresolvable `current` throws before anything is removed.
// Called daily by @system-modules/systemlogs/hooks@worker/day.systemlogs-retention.mjs.
export function pruneRuns(paths, { before, keep = [] } = {}) {
    if (!(before instanceof Date) || Number.isNaN(before.getTime())) throw new Error("pruneRuns needs a valid `before` date");
    const kept = new Set([currentRun(paths), ...keep.filter((entry) => fs.existsSync(entry)).map((entry) => fs.realpathSync(entry))]);
    const removed = [];
    const failures = [];
    for (const name of fs.readdirSync(paths.log).sort()) {
        const match = RUN_NAME.exec(name);
        if (!match) continue;
        const directory = path.join(paths.log, name);
        if (kept.has(directory) || !fs.lstatSync(directory).isDirectory()) continue;
        const started = Date.parse(match[1] + "T" + match[2] + ":" + match[3] + ":" + match[4] + match[5] + "Z");
        if (!(started < before.getTime())) continue;
        try {
            fs.rmSync(directory, { recursive: true });
            removed.push(name);
        } catch (error) {
            failures.push(name + ": " + error.message);
        }
    }
    if (failures.length) throw new Error("Run log retention removed " + removed.length + " run(s), then failed: " + failures.join("; "));
    return { removed };
}

// The archives that carry no run names: `legacy/` (var/project.log, tooling/migrate-runtime.sh) and
// `mongodb-legacy/<origin>/` (old mongod logs, tooling/migrate-datastore.mjs). Their content is aged per file by mtime.
const LEGACY_LOGS = ["legacy", "mongodb-legacy"];

// Removes every regular file under the legacy archives last modified before `before`, then the subdirectories
// that became empty; the archive roots stay. Nothing is followed or removed through a symlink, and a root that is a
// symlink or not directly inside paths.log is refused, so run directories, `current` and launcher.log are out of
// reach by construction. Returns the removed paths relative to paths.log; failures throw after the whole pass.
// Called daily by @system-modules/systemlogs/hooks@worker/day.systemlogs-retention.mjs.
export function pruneLegacyLogs(paths, { before } = {}) {
    if (!(before instanceof Date) || Number.isNaN(before.getTime())) throw new Error("pruneLegacyLogs needs a valid `before` date");
    const removed = [];
    const failures = [];
    const walk = (directory) => {
        let empty = true;
        for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
            const target = path.join(directory, entry.name);
            try {
                if (entry.isDirectory()) {
                    if (walk(target)) {
                        fs.rmdirSync(target);
                        removed.push(path.relative(paths.log, target) + "/");
                        continue;
                    }
                } else if (entry.isFile() && fs.lstatSync(target).mtimeMs < before.getTime()) {
                    fs.unlinkSync(target);
                    removed.push(path.relative(paths.log, target));
                    continue;
                }
            } catch (error) {
                failures.push(path.relative(paths.log, target) + ": " + error.message);
            }
            empty = false;
        }
        return empty;
    };
    for (const name of LEGACY_LOGS) {
        const root = path.join(paths.log, name);
        const stat = fs.lstatSync(root, { throwIfNoEntry: false });
        if (!stat) continue;
        if (!stat.isDirectory() || path.dirname(fs.realpathSync(root)) !== fs.realpathSync(paths.log)) {
            failures.push(name + ": not a project-local directory, left untouched");
            continue;
        }
        walk(root);
    }
    if (failures.length) throw new Error("Legacy log retention removed " + removed.length + " entr(y/ies), then failed: " + failures.join("; "));
    return { removed };
}

export function startAttempt(directory, starter, thread) {
    for (const value of [starter, thread]) {
        if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error("Invalid starter/thread log name: " + value);
    }
    const parent = path.join(directory, "threads", starter + "." + thread);
    fs.mkdirSync(parent, { recursive: true });
    for (let attempt = 1; ; attempt++) {
        const name = String(attempt).padStart(3, "0");
        const target = path.join(parent, name);
        try { fs.mkdirSync(target); } catch (error) {
            if (error.code === "EEXIST") continue;
            throw error;
        }
        fs.writeFileSync(path.join(target, "attempt.json"), JSON.stringify({ starter, thread, attempt, started: new Date().toISOString() }) + "\n");
        const pointer = path.join(parent, ".current-" + randomUUID());
        fs.symlinkSync(name, pointer);
        fs.renameSync(pointer, path.join(parent, "current"));
        return target;
    }
}
