// @DOC Back up and adopt stopped-instance stores, separating MongoDB data from retained runtime state.
import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { datastorePaths, assertDatastoreLocal } from "../core/datastore-paths.mjs";
import { assertBackupSpace } from "../core/backup-space.mjs";
import { runtimePaths } from "../core/runtime-paths.mjs";

function exists(target) {
    try { fs.lstatSync(target); return true; } catch (error) {
        if (error.code === "ENOENT") return false;
        throw error;
    }
}

function localDirectory(target) {
    const stat = fs.lstatSync(target);
    if (!stat.isDirectory() || fs.realpathSync(target) !== target) throw new Error("Adoption requires a local directory: " + target);
    return stat;
}

function inspectStore(root) {
    const pending = [root];
    let files = 0;
    let bytes = 0;
    while (pending.length > 0) {
        const directory = pending.pop();
        for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
            const target = path.join(directory, entry.name);
            if (entry.isSymbolicLink()) throw new Error("Review linked content before adoption: " + target);
            if (entry.isDirectory()) pending.push(target);
            else if (entry.isFile()) { files++; bytes += fs.statSync(target).size; }
        }
    }
    return { files, bytes };
}

function listener(socketPath) {
    return new Promise((resolve, reject) => {
        const socket = net.createConnection(socketPath);
        socket.once("connect", () => { socket.destroy(); resolve(true); });
        socket.once("error", (error) => {
            if (["ENOENT", "ECONNREFUSED"].includes(error.code)) resolve(false);
            else reject(error);
        });
        socket.setTimeout(1500, () => { socket.destroy(); reject(new Error("Cannot establish whether a writer owns " + socketPath)); });
    });
}

async function assertStopped(paths, runtime) {
    // Also catch a manually started mongod that does not hold the application lock.
    for (const pid of fs.readdirSync("/proc").filter((name) => /^\d+$/.test(name))) {
        let args;
        try { args = fs.readFileSync("/proc/" + pid + "/cmdline", "utf8").split("\0"); } catch (error) {
            if (["ENOENT", "ESRCH", "EACCES"].includes(error.code)) continue;
            throw error;
        }
        if (!path.basename(args[0] || "").startsWith("mongod")) continue;
        const index = args.indexOf("--config");
        if (index >= 0 && args[index + 1]) {
            let config;
            try { config = fs.realpathSync(args[index + 1]); } catch { config = path.resolve(args[index + 1]); }
            if ([path.join(paths.cwd, "mongodb/mongod.conf"), path.join(paths.mongodb, "mongod.conf"), path.join(runtime.mongodb, "mongod.conf")].includes(config)) throw new Error("Stop project mongod before migration (pid " + pid + ")");
        }
        const dbIndex = args.indexOf("--dbpath");
        if (dbIndex >= 0 && [path.join(paths.cwd, "mongodb/data"), path.join(paths.database, "mongodb-data"), paths.mongodbData].includes(path.resolve(args[dbIndex + 1] || "."))) {
            throw new Error("Stop project mongod before migration (pid " + pid + ")");
        }
    }
    for (const socket of [path.join(paths.cwd, "maildir/maildir.socket"), path.join(paths.maildir, "maildir.socket"), path.join(runtime.processes, "mongodb/mongod.sock")]) {
        if (await listener(socket)) throw new Error("Stop the writer listening at " + socket);
    }
}

async function main() {
    const mode = process.argv[2];
    if (!["--dry-run", "--apply"].includes(mode)) throw new Error("Use migrate-datastore.sh --dry-run or --apply");
    const paths = datastorePaths(process.argv[3]);
    const runtime = runtimePaths(paths.cwd);
    assertDatastoreLocal(paths);
    const marker = path.join(paths.root, ".migration-in-progress");
    if (exists(marker)) throw new Error("Incomplete earlier migration: inspect " + marker + " and its backup manifest before recovery");
    if (exists(path.join(paths.cwd, "mongodb/data")) && exists(path.join(paths.database, "mongodb-data"))) {
        throw new Error("MongoDB data conflict: legacy directory and preview datastore both contain data roots; neither changed");
    }
    const candidates = [["maildir", paths.maildir], ["datastore/database/mongodb-data", paths.mongodbData], ["database", paths.documentFiles]];
    const oldMongo = path.join(paths.cwd, "mongodb");
    for (const origin of [oldMongo, paths.mongodb]) {
        if (!exists(origin)) continue;
        localDirectory(origin);
        const tag = origin === oldMongo ? "root" : "datastore";
        for (const name of fs.readdirSync(origin)) {
            if (name === "data" && origin === paths.mongodb) continue;
            let target = path.join(runtime.mongodb, name);
            if (name === "data") target = paths.mongodbData;
            if (name === "log") target = path.join(runtime.log, "mongodb-legacy", tag);
            if (name === "run") target = path.join(runtime.processes, "mongodb-legacy", tag);
            candidates.push([path.relative(paths.cwd, path.join(origin, name)), target]);
        }
    }
    const targets = new Set();
    const moves = candidates.filter(([legacy]) => exists(path.join(paths.cwd, legacy)))
        .map(([legacy, target]) => {
            const source = path.join(paths.cwd, legacy);
            const stat = fs.lstatSync(source);
            if (fs.realpathSync(source) !== source || (!stat.isDirectory() && !stat.isFile())) {
                throw new Error("Review linked or special content before adoption: " + source);
            }
            if (exists(target) || targets.has(target)) throw new Error("Datastore conflict: " + source + " and " + target + " both exist; neither changed");
            targets.add(target);
            if (stat.dev !== fs.statSync(paths.cwd).dev) throw new Error("Cross-filesystem adoption needs a reviewed copy procedure: " + source);
            const inventory = stat.isDirectory() ? inspectStore(source) : { files: 1, bytes: stat.size };
            return { legacy, source, target, inode: stat.ino, device: stat.dev, ...inventory };
        });
    for (const target of [runtime.root, runtime.mongodb, runtime.log, runtime.processes]) {
        if (exists(target)) localDirectory(target);
    }
    for (const move of moves) process.stdout.write("Back up, then move " + move.source + " -> " + move.target + "\n");
    if (mode === "--dry-run") { process.stdout.write("Dry run: no files changed\n"); return; }
    await assertStopped(paths, runtime);
    if (moves.length === 0) { process.stdout.write("Datastore adoption already complete; no files changed\n"); return; }
    // Retained runtime reports are excluded from installation copies and cleanup.
    for (const target of [runtime.root, runtime.reports]) if (exists(target)) localDirectory(target);
    fs.mkdirSync(runtime.reports, { recursive: true });
    localDirectory(runtime.root);
    localDirectory(runtime.reports);
    const backupParent = path.join(runtime.reports, "datastore-migrations");
    fs.mkdirSync(backupParent, { recursive: true, mode: 0o700 });
    localDirectory(backupParent);
    assertBackupSpace(moves, fs.statfsSync(backupParent, { bigint: true }));
    const backup = path.join(backupParent, new Date().toISOString().replaceAll(":", "-") + "-" + randomUUID().slice(0, 8));
    fs.mkdirSync(backup, { mode: 0o700 });
    const manifest = { project: paths.cwd, backup, started: new Date().toISOString(), complete: false, moves };
    const save = () => fs.writeFileSync(path.join(backup, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n", { mode: 0o600 });
    fs.mkdirSync(paths.database, { recursive: true });
    let ownsMarker = false;
    try {
    fs.writeFileSync(marker, path.join(backup, "manifest.json") + "\n", { flag: "wx", mode: 0o600 });
    ownsMarker = true;
    save();
    process.stdout.write("Backup and recovery manifest: " + backup + "\n");
    for (const move of moves) {
        const destination = path.join(backup, move.legacy);
        fs.mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 });
        execFileSync("cp", ["--archive", "--reflink=auto", "--", move.source, destination], { stdio: "inherit" });
        move.backup = destination;
        save();
    }
    } catch (error) {
        let recovery = "";
        if (ownsMarker) {
            try { fs.unlinkSync(marker); }
            catch { recovery = "; marker could not be removed: " + marker; }
        }
        throw new Error("Backup failed; sources untouched. Partial backup retained at " + backup + recovery + ": " + error.message, { cause: error });
    }
    // Recovery/version markers are moved intact; database files already in datastore stay in place.
    await assertStopped(paths, runtime);
    for (const move of moves) {
        if (exists(move.target)) throw new Error("Destination appeared during backup; source retained: " + move.target);
        fs.mkdirSync(path.dirname(move.target), { recursive: true, mode: 0o700 });
        localDirectory(path.dirname(move.target));
        if (fs.statSync(path.dirname(move.target)).dev !== move.device) throw new Error("Destination filesystem differs; source retained: " + move.target);
        fs.renameSync(move.source, move.target);
        if (fs.statSync(move.target).ino !== move.inode) throw new Error("Unexpected inode after rename: " + move.target);
        move.moved = true;
        save();
    }
    if (exists(oldMongo) && fs.readdirSync(oldMongo).length === 0) fs.rmdirSync(oldMongo);
    manifest.complete = true;
    save();
    fs.unlinkSync(marker);
    process.stdout.write("DATASTORE MIGRATION OK; backup retained at " + backup + "\n");
}

try { await main(); } catch (error) {
    process.stderr.write("Datastore migration refused: " + error.message + "\n");
    process.exitCode = 1;
}
