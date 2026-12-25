// @DOC The one rule for every Unix socket path the framework creates: byte limits, fit-or-fail and fit-or-relocate builders, the master pre-flight and the short fixture-root allocator.
/* @DOC
## Unix socket paths
A Unix socket path is limited by `sun_path`: 107 usable bytes on Linux and 103 on Darwin, reserving one byte for NUL. mongod is held to 103
(`@installation-modules/mongodb/provision.sh` refuses longer). Every socket the framework creates gets its path here:

- **Fit-or-fail** — sockets that outside tools address by a fixed path stay where they are and are refused with
  `<consumer>: Unix socket path is N bytes (limit L): <path>`: the CLI sockets (`cliSocketPath`), the maildir
  socket (`maildirSocketPath`), the service-control sockets and, in bash, the instance mongod socket.
- **Fit-or-relocate** — sockets the framework addresses on both ends (zeromq thread pairs, `endpointPath`) stay in
  the project when they fit; otherwise they move to `/tmp/bp-<sha256(directory)[:12]>/`. Fixture sockets get a
  short private root from `allocateShortRoot`: `runtime/temporary` when it fits, else a mkdtemp root in the OS
  temporary directory (`/tmp` when `TMPDIR` points into `/run/user`); `choosePlacement` refuses any candidate
  under `/run/user`, so a checkout there also falls back to the temporary directory. If the per-user path is too
  long on Darwin, the last candidate is the validated physical system temporary directory `/private/tmp`.

The socket base is never the systemd-logind runtime directory `/run/user/<uid>`: logind removes it when the user's
last login session ends, and the service holds no session, so an operator's SSH logout would delete live sockets
and fixture roots. Lingering would keep it, but it can be switched off under a running process, so it is not used
either. `/tmp` persists for the process's lifetime (systemd-tmpfiles skips live sockets and non-empty directories).

The master runs `preflightInstanceSockets` before the first fork, so an instance whose root is too long stops
with one `# FATAL` line instead of a stack trace from the zmq binding or a crash loop.

Module code reads these exports as `ß.UNIX_SOCKETS` (published by `@boilerplate/thread.mjs`); only core, tooling
and the standalone clients tagged `// @standalone-core-import` (`cli/cli.mjs`, `maildir/deliver.mjs`) import this file.
*/
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";

import { host } from "../platform/index.mjs";

export const SUN_PATH_MAX = host.socketBytes;
export const MONGOD_SOCKET_MAX = 103; // provision.sh's refusal threshold; a mongodb-provision-socket-limit selftest pins the two together
export const PLACEMENT_MARGIN = 8; // fixture placement headroom only; the limits themselves are never relaxed
const MKDTEMP_SUFFIX = "XXXXXX";
// The relocation directory name; ensureSocketDirectory only manages directories of this shape.
const RELOCATED = /^bp-[0-9a-f]{12}$/;

export class SocketPathError extends Error {
    constructor(consumer, socketPath, limit) {
        super(consumer + ": Unix socket path is " + socketBytes(socketPath) + " bytes (limit " + limit + "): " + socketPath);
        this.name = "SocketPathError";
    }
}

export function socketBytes(socketPath) {
    return Buffer.byteLength(String(socketPath), "utf8");
}

export function assertSocketPath(socketPath, { limit = SUN_PATH_MAX, consumer = "socket" } = {}) {
    if (socketBytes(socketPath) > limit) throw new SocketPathError(consumer, socketPath, limit);
    return socketPath;
}

// The logind runtime directory (any uid): it vanishes with the user's last login session (see the @DOC above).
export function isLogindRuntime(dir) {
    return typeof dir === "string" && /^\/run\/user(\/|$)/.test(path.resolve(dir));
}

// Decision: the shared base is a fixed path, never XDG_RUNTIME_DIR or TMPDIR. Both ends of a zeromq pair (and a
// CLI session over SSH versus the systemd service) must compute the same path, and their environments differ.
export function sharedBases() {
    return ["/tmp"];
}

function existingDirectory(dir) {
    try {
        return fs.statSync(dir).isDirectory();
    } catch {
        return false;
    }
}

export function unixSocketPath(directory, name, { limit = SUN_PATH_MAX, consumer = "socket", bases = sharedBases(), exists = existingDirectory } = {}) {
    const local = path.join(directory, name);
    if (socketBytes(local) <= limit) return local;
    const key = "bp-" + createHash("sha256").update(path.resolve(directory)).digest("hex").slice(0, 12);
    // The first existing base where the whole path fits; the order is fixed, so both ends pick the same one.
    const candidates = bases.filter((b) => exists(b)).map((b) => path.join(b, key, name));
    const fitting = candidates.find((p) => socketBytes(p) <= limit);
    if (fitting !== undefined) return fitting;
    if (candidates.length === 0) throw new SocketPathError(consumer + " (no " + bases.join(" or ") + " to relocate into)", local, limit);
    throw new SocketPathError(consumer + " (relocation into " + bases.join(" or ") + " does not fit either)", local, limit);
}

// Creates a relocation directory (mode 0700) and refuses one this uid does not own or others can write: the
// name is predictable, so a pre-created directory in /tmp must never receive this instance's sockets.
// An in-project socket directory is left alone; createRuntime owns it.
export function ensureSocketDirectory(socketPath, { uid = process.getuid() } = {}) {
    const dir = path.dirname(socketPath);
    if (!RELOCATED.test(path.basename(dir))) return socketPath;
    try {
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    } catch (e) {
        throw new Error("socket directory " + dir + " could not be created (" + (e?.code || e) + ")", { cause: e });
    }
    const st = fs.lstatSync(dir);
    if (!st.isDirectory() || st.isSymbolicLink() || st.uid !== uid || (st.mode & 0o077) !== 0) {
        throw new Error("socket directory " + dir + " is not a private directory of uid " + uid + " (owner " + st.uid + ", mode " + (st.mode & 0o777).toString(8) + ") — remove it");
    }
    return socketPath;
}

// zeromq: <from>-<to>.sock. The outgoing end of A→B and the incoming end of B (thread=A) compute the same name.
export function endpointPath(processes, from, to, options = {}) {
    return unixSocketPath(path.join(processes, "sockets"), from + "-" + to + ".sock", { consumer: "rpc/zeromq", ...options });
}

export function cliSocketPath(processes, thread) {
    return assertSocketPath(path.join(processes, "cli", "ipc-" + thread + ".socket"), { consumer: "cli" });
}

export function maildirSocketPath(maildir) {
    return assertSocketPath(path.join(maildir, "maildir.socket"), { consumer: "maildir" });
}

// Master pre-flight, before the first fork: every zeromq pair, every thread's CLI socket (task threads too: the
// CLI module loads in every thread) and the maildir socket when that module is composed.
export function preflightInstanceSockets({ processes, maildir, threads, maildirComposed = false }) {
    for (const from of threads) for (const to of threads) if (from !== to) ensureSocketDirectory(endpointPath(processes, from, to));
    for (const thread of threads) cliSocketPath(processes, thread);
    if (maildirComposed) maildirSocketPath(maildir);
}

// ── Fixture roots ─────────────────────────────────────────────────────────────────────────────────────────────
// A fixture creates a private root and sockets beneath it (`sockets`: paths relative to the root, each with its
// own limit). Placement prefers `<checkout>/runtime/temporary`; when the deepest socket would not fit with the
// margin, it falls back to a validated private base. A base under /run/user is never usable, wherever the
// candidate came from (a checkout under /run/user/<uid> included). A base is usable only when it is an existing real
// directory, owned by this uid, not writable by group/other, and writable; the sticky world-writable shape (the
// root-owned OS temporary directory) is accepted only for the last candidate, since the mkdtemp root inside it
// is private and unpredictable.

export async function validateBase(dir, { uid = process.getuid(), lstat = fsp.lstat, access = fsp.access, allowStickyWorldWritable = false } = {}) {
    if (typeof dir !== "string" || !path.isAbsolute(dir)) return { ok: false, reason: "not-absolute" };
    let st;
    try {
        st = await lstat(dir);
    } catch (e) {
        return { ok: false, reason: e?.code === "ENOENT" ? "absent" : "unreadable" };
    }
    if (st.isSymbolicLink()) return { ok: false, reason: "symlink" };
    if (!st.isDirectory()) return { ok: false, reason: "not-directory" };
    const mode = st.mode & 0o777;
    const sticky = (st.mode & 0o1000) !== 0;
    // A sticky world-writable directory owned by a foreign uid is refused: its owner can rename or replace
    // entries regardless of the sticky bit. Only root's (the system /tmp shape) or our own is accepted.
    const stickyShared = allowStickyWorldWritable && sticky && (mode & 0o002) !== 0 && (st.uid === 0 || st.uid === uid);
    if (!stickyShared) {
        if (st.uid !== uid) return { ok: false, reason: "not-owned" };
        if ((mode & 0o022) !== 0) return { ok: false, reason: "shared-writable" };
    }
    try {
        await access(dir, fsp.constants.W_OK | fsp.constants.X_OK);
    } catch {
        return { ok: false, reason: "not-writable" };
    }
    return { ok: true };
}

// No XDG_RUNTIME_DIR or /run/user/<uid> candidate, and a TMPDIR pointing into /run/user is replaced by /tmp.
export function defaultCandidates({ checkout, tmpdir = os.tmpdir() }) {
    const candidates = [
        { name: "runtime/temporary", dir: path.join(checkout, "runtime", "temporary"), preferred: true },
        { name: "os.tmpdir", dir: isLogindRuntime(tmpdir) ? "/tmp" : tmpdir, allowStickyWorldWritable: true },
    ];
    if (host.shortFixtureBase && host.shortFixtureBase !== tmpdir) {
        candidates.push({ name: "short-temporary", dir: host.shortFixtureBase, allowStickyWorldWritable: true });
    }
    return candidates;
}

// The socket whose headroom is smallest under a root at `base/<prefix>XXXXXX`, with its measured bytes.
export function deepestSocket(base, prefix, sockets) {
    const holder = path.join(base, String(prefix) + MKDTEMP_SUFFIX);
    let worst = null;
    for (const s of sockets) {
        const full = path.join(holder, s.path);
        const bytes = socketBytes(full);
        const limit = s.limit ?? SUN_PATH_MAX;
        if (worst === null || bytes - limit > worst.bytes - worst.limit) worst = { path: full, bytes, limit };
    }
    return worst;
}

// Picks the first candidate where every socket fits within its limit minus the margin. The preferred (project)
// base is created when it fits; private fallbacks must also pass validateBase. `considered` records each verdict.
export async function choosePlacement({ prefix, sockets, candidates, margin = PLACEMENT_MARGIN, uid = process.getuid(), lstat = fsp.lstat, access = fsp.access, mkdir = fsp.mkdir }) {
    const considered = [];
    for (const c of candidates) {
        const { bytes, limit } = deepestSocket(c.dir, prefix, sockets);
        // Every candidate, the checkout's own runtime/temporary and caller-supplied ones included, before any mkdir.
        if (isLogindRuntime(c.dir)) {
            considered.push({ name: c.name, dir: c.dir, bytes, verdict: "unusable: logind-runtime" });
            continue;
        }
        if (bytes + margin > limit) {
            considered.push({ name: c.name, dir: c.dir, bytes, verdict: "too-long" });
            continue;
        }
        if (c.preferred) {
            try {
                await mkdir(c.dir, { recursive: true });
            } catch (e) {
                considered.push({ name: c.name, dir: c.dir, bytes, verdict: "unusable: " + (e?.code || e) });
                continue;
            }
        }
        const v = await validateBase(c.dir, { uid, lstat, access, allowStickyWorldWritable: !!c.allowStickyWorldWritable });
        if (!v.ok) {
            considered.push({ name: c.name, dir: c.dir, bytes, verdict: "unusable: " + v.reason });
            continue;
        }
        considered.push({ name: c.name, dir: c.dir, bytes, verdict: "chosen" });
        return { base: c.dir, name: c.name, bytes, considered };
    }
    return { base: null, name: null, bytes: null, considered };
}

// verify() re-measures every declared socket under the ACTUAL root (never the estimate) and throws
// SocketPathError naming the path and its bytes; call it before anything binds. cleanup() removes only the root.
export async function allocateShortRoot({ prefix, sockets, checkout, log = () => {}, candidates, margin = PLACEMENT_MARGIN, consumer = "fixture" }) {
    const choice = await choosePlacement({ prefix, sockets, candidates: candidates || defaultCandidates({ checkout }), margin });
    if (!choice.base) {
        const { path: deepest, limit } = deepestSocket(path.join(checkout, "runtime", "temporary"), prefix, sockets);
        throw new Error("no usable fixture base: " + consumer + " socket " + deepest + " must stay within " + limit + " bytes (placement margin " + margin + "); considered " + JSON.stringify(choice.considered));
    }
    const root = await fsp.mkdtemp(path.join(choice.base, String(prefix)));
    await fsp.chmod(root, 0o700);
    log(consumer + " root " + root + " in " + choice.name + " (deepest socket path " + choice.bytes + " bytes of " + deepestSocket(choice.base, prefix, sockets).limit + ", margin " + margin + ")");
    return {
        root,
        base: choice.base,
        name: choice.name,
        bytes: choice.bytes,
        considered: choice.considered,
        socket(relative) {
            const s = sockets.find((x) => x.path === relative);
            return assertSocketPath(path.join(root, relative), { limit: s?.limit ?? SUN_PATH_MAX, consumer });
        },
        // `actual` is the root as the fixture will spell it (a realpath can be longer than the mkdtemp result).
        verify(actual = root) {
            for (const s of sockets) assertSocketPath(path.join(actual, s.path), { limit: s.limit ?? SUN_PATH_MAX, consumer });
            return actual;
        },
        cleanup() {
            return fsp.rm(root, { recursive: true, force: true });
        },
    };
}

// Published as ß.UNIX_SOCKETS.MODULE_URL: a selftest's child process, which has no ß, imports this file from it.
export const MODULE_URL = import.meta.url;
