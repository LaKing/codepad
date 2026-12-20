// @DOC RPC handler to load and watch a project directory using inotifywait
// Recursively scans all files/directories, registers them in Files store, and sets up real-time monitoring
// Emits filesEvent hooks on file create/modify/delete/attrib changes

import { spawn } from "child_process";
import fs from "fs";
import path from "path";
import { createWatchQueue } from "../include/watchQueue.mjs";

// The exclusion rules live in store@servers/Files.mjs (`Files.exclusion()`, `Files.exclusionPattern()`),
// so the initial scan, the inotifywait exclude pattern and the manual rescan agree on what is excluded.
// This file used to keep its own copy under a different env name with a different default, which
// is why a manual reload could change the tree's contents. An excluded directory is registered and
// flagged, never descended.

// Track active inotify processes for potential restart
const inotifyProcesses = new Map();

// Reap the long-lived inotifywait grandchildren on thread teardown. The framework's per-thread
// restart / crash-respawn kills the Node thread but orphans these OS children into the cgroup,
// leaking recursive watch-sets until the kernel inotify limit is exhausted (which silently breaks
// file watching server-wide). `exit` fires on the graceful {command:exit}→process.exit path and on
// crash exits; SIGKILL is uncatchable and is handled by the systemd cgroup kill. (audit 2026-07-02 #017)
process.on("exit", () => {
    for (const proc of inotifyProcesses.values()) {
        try { proc.kill("SIGKILL"); } catch { /* already gone */ }
    }
    inotifyProcesses.clear();
});

export default async function load({ project, root, projectRoots = [] }) {
    const log = (...a) => {};
	//const log = console.log;

    const Files = this.store.Files;
    const filesEvent = this.filesEvent;
    const scanConfinement = this.scanConfinement;

    // Containment + cycle/depth guards (audit 2026-07-02 #007): follow a symlinked directory
    // only when its real target stays within a serveable root (this project, or any other
    // registered project — see scanConfinement in module@servers.mjs), never re-enter a dir on
    // the descent chain, and cap recursion depth — so an in-root symlink cannot ingest host files
    // (arbitrary-read + registry-growth) and a symlink cycle cannot hang boot. Compares against the
    // REAL roots so a symlinked projects-dir ancestor does not defeat the check.
    //
    // Re-resolved rather than captured: this watcher outlives later project discoveries, and a
    // snapshot would keep refusing symlinks into projects registered since it started.
    let realRoot;
    let confined;
    let isProjectRoot;
    const syncConfinement = async () => {
        ({ realRoot, confined, isProjectRoot } = await scanConfinement(root, projectRoots));
    };
    await syncConfinement();
    // Before the scan and the watcher: both read the project's `.codepadignore` rules (include/projectExclusions.mjs).
    Files.loadProjectExclusions(root);
    const MAX_DEPTH = 64;

    // Cycle guard on the CURRENT DESCENT CHAIN — see the matching note in store@servers/Files.mjs.
    // Two sibling symlinks to the same directory are two real places in the tree and must both be
    // walked and aliased; only a link reaching back onto its own chain can recurse forever. The
    // chain holds CANONICAL paths only, so one ancestor cannot appear under two spellings.
    const isCycle = (real, ancestors) => ancestors.some((a) => a === real || a.startsWith(real + path.sep));

    const readDirectory = async (directory, depth = 0, ancestors = [realRoot], canonicalDir = realRoot, owner = { root, project }) => {
        if (depth > MAX_DEPTH) return;
        // Exclusion is decided per CHILD below, where the canonical parent is known: a `/name` rule
        // applies only when that parent is a project root.
        const atProjectTop = isProjectRoot(canonicalDir);
        const entries = await fs.promises.readdir(directory, { withFileTypes: true });

        for (const entry of entries) {
            const filename = entry.name;
            const fullpath = path.resolve(path.join(directory, filename));

            try {
                if (entry.isSymbolicLink()) {
                    try {
                        const realpath = await fs.promises.realpath(fullpath);

                        // get stats of the target
                        const stat = await fs.promises.stat(realpath);

                        if (stat.isDirectory()) {
                            log(`${project} Symbolic link to directory: ${fullpath} -> ${realpath} as ${directory}`);
                            // Shown but never followed: an excluded link is neither walked nor aliased.
                            const excluded = Files.exclusion(filename, atProjectTop, fullpath);
                            await Files.createDirectory({ project: owner.project, directory: fullpath, excluded });
                            if (!excluded && confined(realpath) && !isCycle(realpath, ancestors)) {
                                // `inotifywait -r` will not descend this link, so register the
                                // mirror instead: the target lives inside some registered project,
                                // whose own watcher already reports it, and processEvent fans those
                                // events back to this path. That is what keeps a symlinked folder
                                // live without a second watcher (and without more inotify watches).
                                // If the cap refuses the alias, skip the walk too rather than show
                                // a subtree we cannot keep current.
                                if (await Files.registerAlias({ root: owner.root, real: realpath, link: fullpath, project: owner.project }))
                                    await readDirectory(fullpath, depth + 1, [...ancestors, realpath], realpath, owner);
                            }
                        } else if (stat.isFile()) {
                            log(`${project} Symbolic link to file: ${fullpath} -> ${realpath}`);
                            await Files.createFile({ project: owner.project, directory, filename });
                        }
                    } catch (err) {
                        ß.ntc(`[Codepad] Broken symlink ${fullpath}: ${err.message}`);
                    }
                } else if (entry.isDirectory()) {
                    log(`${project} Existing directory: ${fullpath}`);
                    const excluded = Files.exclusion(filename, atProjectTop, fullpath);
                    await Files.createDirectory({ project: owner.project, directory: fullpath, excluded });
                    if (excluded) continue;
                    // Physical child of a physical parent — canonical without a syscall.
                    const canonicalChild = path.join(canonicalDir, filename);
                    if (!isCycle(canonicalChild, ancestors))
                        await readDirectory(fullpath, depth + 1, [...ancestors, canonicalChild], canonicalChild, owner);
                } else if (entry.isFile()) {
                    log(`${project} Existing file: ${fullpath}`);
                    await Files.createFile({ project: owner.project, directory, filename });
                }
            } catch (err) {
                log(`Error processing ${fullpath}: ${err.message}`);
            }
        }
    };

    // A fresh scan supersedes whatever this root registered before (re-entry after a thread restart,
    // a repointed/removed symlink, or a retry after a failed activation). The walk below is ADDITIVE,
    // so entries that disappeared while this project was unwatched would otherwise survive — clear
    // the root's registry generation as well as its aliases.
    await Files.clearAliases(root);
    await Files.clearRoot(root);

    // First, read all existing files and directories in the root
    await readDirectory(root);

    const processEvent = async (line) => {
        // Parse inotifywait output: "<directory>/ <event> <filename>"
        // Directory ends with /, event is a single word, filename may contain spaces
        const match = line.match(/^(.+\/)\s+(\S+)\s+(.*)$/);
        if (!match) {
            // Handle directory-only events (no filename)
            const dirMatch = line.match(/^(.+\/)\s+(\S+)$/);
            if (!dirMatch) return;
            const [, dir, event] = dirMatch;
            // Directory-only event, filename is empty
            return processEvent(`${dir} ${event} `);
        }
        let [, directory, eventType, filename] = match;
        directory = path.resolve(directory);
        filename = filename.trim();

        await applyEvent({ project, directory, eventType, filename, owner: { root, project } });

        // Mirror the event onto every symlinked path that reaches this same directory. Those
        // paths belong to OTHER projects' trees (or another spot in this one) and are not watched
        // — this fan-out is the only thing that keeps them current. One level only: an alias
        // target is a real path, so a mirrored event can never legitimately need mirroring again,
        // and refusing to recurse makes mutually-symlinked projects impossible to loop.
        //
        // The mirrored call carries the ALIAS OWNER's root and project, not this watcher's: if the
        // event itself creates a symlink, the new alias belongs to the owner's generation, or a
        // rescan of the true owner would never retire it.
        for (const alias of await Files.aliasDirectories(directory)) {
            await applyEvent({
                project: alias.project || project,
                directory: alias.directory,
                eventType,
                filename,
                owner: { root: alias.root || root, project: alias.project || project },
            });
        }

        // The fan-out above maps the event's PARENT directory, which cannot reach an alias whose
        // real target is the deleted entry itself: removing B/target arrives as directory=B,
        // filename=target, and B is not inside B/target. Without this, every A/link -> B/target
        // survives as a ghost folder with a live alias. Retire those explicitly.
        if (DESTRUCTIVE.has(eventType)) {
            const target = path.join(directory, filename || "");
            let realTarget = target;
            try {
                // The entry is already gone; canonicalize the surviving parent and re-append.
                realTarget = path.join(await fs.promises.realpath(directory), filename || "");
            } catch {
                /* parent gone too — fall back to the lexical path */
            }

            // One event PER REMOVED LINK, named by the link. Each is a directory that vanished from a
            // different project's tree, and Workspaces retires expanded paths, pads and selections by
            // path — naming the real target instead would clear none of them.
            const orphaned = await Files.dropAliasesForTarget(realTarget);
            for (const alias of orphaned) {
                if (alias.link === target) continue; // already emitted by the normal path above
                await filesEvent({ deleteDirectory: { project: alias.project || project, directory: alias.link } });
            }
        }
    };

    // Events after which a path no longer resolves, so any alias pointing AT it must be retired.
    const DESTRUCTIVE = new Set(["DELETE", "DELETE,ISDIR", "MOVED_FROM", "MOVED_FROM,ISDIR"]);

    // inotify never reports ISDIR for a symlink — it does not follow them — so a newly created
    // link to a directory arrives as a plain CREATE/MOVED_TO and would otherwise be filed as a
    // regular file: an entry with no children and no alias. Detect it, register the mirror, and
    // pull the target in, so a symlink made at runtime behaves like one that existed at boot.
    // Returns true when the path was a symlinked directory and has been handled.
    const adoptSymlinkDir = async (fullpath, owner) => {
        let link;
        try {
            link = await fs.promises.lstat(fullpath);
        } catch {
            return false;
        }
        if (!link.isSymbolicLink()) return false;

        let realpath;
        try {
            realpath = await fs.promises.realpath(fullpath);
            if (!(await fs.promises.stat(realpath)).isDirectory()) return false;
        } catch {
            return false; // broken link — let the normal file path record it
        }

        // Re-resolve the allowed roots: a project discovered since this watcher started must be a
        // legitimate target, otherwise a link made now would be refused and then accepted by the
        // next manual rescan (or vice versa).
        await syncConfinement();

        let canonicalParent = path.dirname(fullpath);
        try {
            canonicalParent = await fs.promises.realpath(path.dirname(fullpath));
        } catch {
            /* fall back to the lexical parent */
        }

        const excluded = Files.exclusion(path.basename(fullpath), isProjectRoot(canonicalParent), fullpath);
        await Files.createDirectory({ project: owner.project, directory: fullpath, excluded });
        // Excluded, or outside every serveable root: registered as a leaf, deliberately not descended.
        if (excluded || !confined(realpath)) return true;

        // Same cycle refusal the initial scan applies. A link created at runtime pointing at its own
        // parent or an ancestor (root/loop -> root) would otherwise be walked once and left with a
        // permanent fan-out mapping, which the boot scan would never have accepted.
        if (canonicalParent === realpath || canonicalParent.startsWith(realpath + path.sep)) {
            ß.ntc(`[files] refusing runtime symlink cycle ${fullpath} -> ${realpath}`);
            return true;
        }

        if (await Files.registerAlias({ root: owner.root, real: realpath, link: fullpath, project: owner.project }))
            await readDirectory(fullpath, 1, [realRoot, canonicalParent, realpath], realpath, owner);
        return true;
    };

    // Register a directory that appeared at runtime, flagged when an exclusion rule matches it. Returns
    // true when it is excluded, so the caller does not scan it. The top-level test uses the parent's
    // CANONICAL path, exactly as the initial scan does, so an event mirrored onto a symlinked path is
    // judged by where the directory really lives.
    const registerNewDirectory = async (directory, filename, fullpath, project) => {
        let canonicalParent = directory;
        try {
            canonicalParent = await fs.promises.realpath(directory);
        } catch {
            /* fall back to the lexical parent */
        }
        const excluded = Files.exclusion(filename, isProjectRoot(canonicalParent), fullpath);
        await Files.createDirectory({ project, directory: fullpath, excluded });
        return Boolean(excluded);
    };

    // Walk a directory that appeared at runtime. inotifywait reports the directory but not the
    // descendants it already contained, so without this a populated tree renders empty until the
    // next refresh. Errors are non-fatal: the refresh path remains the backstop.
    const scanNewDirectory = async (fullpath, owner) => {
        try {
            let canonical = fullpath;
            try {
                canonical = await fs.promises.realpath(fullpath);
            } catch {
                /* fall back to the lexical path */
            }
            await readDirectory(fullpath, 1, [realRoot, canonical], canonical, owner);
        } catch (err) {
            log(`Could not scan new directory ${fullpath}: ${err.message}`);
        }
    };

    const applyEvent = async ({ project, directory, eventType, filename, owner = { root, project } }) => {
        //if (filename === "project.log") return;
        //this.ntc(line);
        const fullpath = path.join(directory, filename || "");

        switch (eventType) {
            case "MODIFY":
                if (filename !== "project.log") log(`${project} File modified: ${directory} ${filename}`);
                await Files.modifyFile({ project, directory, filename });
                await filesEvent({ modifyFile: { project, directory, filename } });
                break;
            case "CREATE":
                log(`${project} File created: ${directory} ${filename}`);
                if (await adoptSymlinkDir(fullpath, owner)) {
                    await filesEvent({ createDirectory: { project, directory: fullpath } });
                    break;
                }
                await Files.createFile({ project, directory, filename });
                await filesEvent({ createFile: { project, directory, filename } });
                break;
            case "DELETE": {
                log(`${project} File deleted: ${directory} ${filename}`);
                // A deleted symlink arrives as a plain DELETE even when it pointed at a directory.
                // If it really was an aliased directory, this is a DIRECTORY removal: emitting
                // deleteFile would only clear an exactly-matching pad and would leave the expanded
                // subdirectories (and a pad inside the alias) pointing into a folder that is gone.
                const wasAlias = await Files.dropAlias({ root: owner.root, link: fullpath });
                if (wasAlias) {
                    await Files.deleteDirectory({ project, directory: fullpath });
                    await filesEvent({ deleteDirectory: { project, directory: fullpath } });
                    break;
                }
                await Files.deleteFile({ project, directory, filename });
                await filesEvent({ deleteFile: { project, directory, filename } });
                break;
            }
            case "CLOSE_WRITE,CLOSE":
                log(`${project} File closed: ${directory} ${filename}`);
                await Files.updateFile({ project, directory, filename });
                await filesEvent({ updateFile: { project, directory, filename } });
                break;
            case "ATTRIB":
                log(`${project} Attrib modified: ${directory} ${filename}`);
                await Files.attribFile({ project, directory, filename });
                await filesEvent({ attribFile: { project, directory, filename } });
                break;
            case "CREATE,ISDIR":
                log(`${project} Dir created: ${directory} ${filename}`);
                // Scan it: a directory can arrive already populated (mkdir -p, an extraction, a
                // rename from outside the watched tree), and registering only the directory itself
                // left it rendering as an empty folder until someone hit refresh.
                if (!(await registerNewDirectory(directory, filename, fullpath, project))) await scanNewDirectory(fullpath, owner);
                await filesEvent({ createDirectory: { project, directory: fullpath } });
                break;
            case "DELETE,ISDIR":
                log(`${project} Dir deleted: ${directory} ${filename}`);
                await Files.dropAlias({ root: owner.root, link: fullpath });
                await Files.deleteDirectory({ project, directory: fullpath });
                await filesEvent({ deleteDirectory: { project, directory: fullpath } });
                break;
            case "MOVED_FROM": {
                log(`${project} File moved away: ${directory} ${filename}`);
                // Same reasoning as DELETE: a symlink moved away is a directory removal when it was
                // an aliased directory, and deleteFile would leave expanded folders and pads inside
                // the old alias pointing at nothing.
                const movedAlias = await Files.dropAlias({ root: owner.root, link: fullpath });
                if (movedAlias) {
                    await Files.deleteDirectory({ project, directory: fullpath });
                    await filesEvent({ deleteDirectory: { project, directory: fullpath } });
                    break;
                }
                await Files.deleteFile({ project, directory, filename });
                await filesEvent({ deleteFile: { project, directory, filename } });
                break;
            }
            case "MOVED_TO":
                log(`${project} File moved in: ${directory} ${filename}`);
                // Force fresh registration by clearing stale entry first
                await Files.deleteFile({ project, directory, filename });
                if (await adoptSymlinkDir(fullpath, owner)) {
                    await filesEvent({ createDirectory: { project, directory: fullpath } });
                    break;
                }
                await Files.createFile({ project, directory, filename });
                await filesEvent({ createFile: { project, directory, filename } });
                // Trigger server-side edit detection so open pads sync new content
                await filesEvent({ serverSideEdit: { project, directory, filename } });
                break;
            case "MOVED_FROM,ISDIR":
                log(`${project} Dir moved away: ${directory} ${filename}`);
                await Files.dropAlias({ root: owner.root, link: fullpath });
                await Files.deleteDirectory({ project, directory: fullpath });
                await filesEvent({ deleteDirectory: { project, directory: fullpath } });
                break;
            case "MOVED_TO,ISDIR":
                log(`${project} Dir moved in: ${directory} ${filename}`);
                // A moved-in tree is populated by definition — scan it, or it shows empty.
                if (!(await registerNewDirectory(directory, filename, fullpath, project))) await scanNewDirectory(fullpath, owner);
                await filesEvent({ createDirectory: { project, directory: fullpath } });
                break;
            case "ATTRIB,ISDIR":
                log(`${project} Attrib modified: ${directory} ${filename}`);
                await Files.attribDirectory({ project, directory: fullpath });
                await filesEvent({ attribDirectory: { project, directory: fullpath } });
                break;
            default:
                log(`Unhandled event: ${eventType} ${fullpath}`);
                break;
        }
    };

    // Start inotifywait with auto-restart capability.
    const startInotify = (restartAttempt = 0) => {
        const maxBackoff = 30000; // 30 seconds max backoff
        const baseDelay = 1000;   // 1 second base delay

        // Same rules as the scanner: nothing inside an excluded directory is watched.
        const excludePattern = Files.exclusionPattern(root);
        const inotify = spawn("inotifywait", ["-m", "-r", "--exclude", excludePattern, "-e", "modify,create,delete,attrib,close_write,move", root]);

        // Store process reference for this project
        inotifyProcesses.set(project, inotify);

        // Capture stdout and process file events sequentially
        // Events must be awaited in order to prevent race conditions
        // (e.g. CLOSE_WRITE racing ahead of CREATE for the same file). The queue is an array, not a
        // promise chain, and an overflow ends in one rescan of the root — see include/watchQueue.mjs.
        //
        // stdout is a byte stream, not a line stream: a chunk boundary lands mid-line whenever the
        // watcher is busy. Carry the trailing partial line over to the next chunk instead of
        // trimming it away — the old `.trim().split("\n")` silently corrupted both halves of every
        // split event, which is exactly the kind of loss that shows up later as a stale tree.
        let carry = "";
        const events = createWatchQueue({
            handle: processEvent,
            onError: (e) => đ(e),
            onOverflow: (dropped) => ß.ntc(`[files] ${project}: ${dropped} file events pending, dropping them and rescanning ${root} once the watcher is quiet`),
            recover: async () => {
                const { complete } = (await Files.rescan(root, projectRoots, project)) || {};
                if (!complete) ß.ntc(`[files] ${project}: overflow rescan of ${root} was incomplete`);
                await filesEvent({ rescanDirectory: { project, directory: root, complete } });
            },
        });
        inotify.stdout.on("data", (data) => {
            const text = carry + data.toString();
            const lines = text.split("\n");
            carry = lines.pop() ?? ""; // last element is the (possibly empty) partial line
            for (const line of lines) {
                if (!line) continue;
                events.push(line);
            }
        });
        // Flush a final unterminated line so the last event before exit is not dropped.
        inotify.stdout.on("end", () => {
            const line = carry;
            carry = "";
            if (line) events.push(line);
        });

        // A spawn failure (inotifywait missing, fork limit) emits 'error'. Without a listener that
        // is an unhandled 'error' event, which takes the whole thread down.
        inotify.on("error", (err) => {
            ß.ntc(`[files] inotifywait for ${project} failed to start: ${err.message}`);
        });

        // Surface the watcher's stderr to a real logger (was routed to a no-op `log`), so the
        // kernel's "upper limit on inotify watches reached" diagnostic is visible. (audit #017)
        // stderr needs the same carry buffer as stdout, and must be judged LINE BY LINE: a chunk
        // holding routine startup text plus a real diagnostic was previously discarded wholesale, and
        // a benign message split across chunks was logged as a fragment. Only EXACT benign lines are
        // suppressed, so an unrecognised diagnostic always surfaces.
        let errCarry = "";
        const BENIGN_STDERR = [
            "Setting up watches.",
            "Setting up watches.  Beware: since -r was given, this may take a while!",
            "Watches established.",
        ];
        const handleStderrLine = (line) => {
            const text = line.trim();
            if (!text) return;
            if (BENIGN_STDERR.includes(text)) return;
            ß.ntc(`[files] inotifywait ${project} stderr: ${text}`);
        };
        inotify.stderr.on("data", (data) => {
            const text = errCarry + data.toString();
            const lines = text.split("\n");
            errCarry = lines.pop() ?? "";
            for (const line of lines) handleStderrLine(line);
        });
        inotify.stderr.on("end", () => {
            const line = errCarry;
            errCarry = "";
            if (line) handleStderrLine(line);
        });

        // Capture exit events and auto-restart
        inotify.on("close", (code) => {
            log(project, `inotifywait process exited with code ${code}`);
            inotifyProcesses.delete(project);

            // Auto-restart with exponential backoff
            const delay = Math.min(baseDelay * Math.pow(2, restartAttempt), maxBackoff);
            ß.ntc(`[files] inotifywait for ${project} exited (code ${code}), restarting in ${delay}ms...`);

            setTimeout(() => {
                // Only restart if this project is still expected to be watched
                if (!inotifyProcesses.has(project)) {
                    ß.msg(`[files] Restarting inotifywait for ${project} (attempt ${restartAttempt + 1})`);
                    startInotify(restartAttempt + 1);
                }
            }, delay);
        });

        // Reset restart counter on successful data reception
        inotify.stdout.once("data", () => {
            if (restartAttempt > 0) {
                ß.msg(`[files] inotifywait for ${project} successfully restarted`);
            }
        });
    };

    startInotify();
}
