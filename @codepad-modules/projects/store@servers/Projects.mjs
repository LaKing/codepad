// @DOC Store managing available projects - auto-discovers *-project directories in PROJECTSDIR
// Exports: load (initial scan), refresh (rescan + start watching new ones), ensureLoaded,
// adopt (seed from ß.PROJECTS), getRoot (get project path), roots, list (get all project names),
// problems (refused / failed / still-activating entries, for the UI), activationBound
import fs from "node:fs/promises"; // Use the promises API of fs
import path from "node:path";

// name -> { root, real?, source: "configured" | "discovered" }. The source decides how a failed
// activation is treated at boot (see ensureLoaded): a configured project is the operator's choice
// and stays strict; an auto-discovered directory may have been created by anyone.
const projects = new Map();

// Lifecycle state per project. Discovery and watching are deliberately separate: a project can
// become KNOWN at any time (boot scan, or a later refresh once someone creates the directory), but
// it must be watched exactly once.
//
//   discovered — in the registry, activation not attempted or the last attempt failed
//   loading    — activation in flight; claimed so two callers cannot both start a watcher. A
//                project whose activation outlived the runtime bound STAYS loading until its loader
//                settles, so a later refresh never starts a second activation for it.
//   active     — activation completed (initial scan done, watcher spawned)
//
// Only `active` is advertised to clients, so a project whose activation threw is never offered.
// NOTE the limit of what `active` means: activation SUCCEEDED once. It does not track live watcher
// health — a watcher that dies later still reads as active. Tracking that needs the per-project
// watcher supervisor described in files/module.md, which is deliberately out of scope here.
const states = new Map();

// Why something on disk is not offered. Reported to clients through problems() so a folder that
// exists but was refused or failed is explained in the UI, not only in the server log.
const refused = new Map(); // directory entry -> reason; rebuilt by every scan
const failures = new Map(); // project -> last activation error message
const pendingSince = new Map(); // project -> ms timestamp its activation outlived the bound

function setState(project, state) {
    if (!projects.has(project)) return;
    states.set(project, state);
}

// In-flight refresh, shared by concurrent callers (see refresh()).
let refreshInFlight = null;

// Runtime activation bound. A refresh must always settle — it is single-flight, so one loader that
// never returns would otherwise block every later discovery until restart. Anything that is not a
// usable positive timer delay falls back to the default; it never disables the bound.
// (Not exported: the store loader refuses non-function named exports. activationBound() returns it.)
const DEFAULT_ACTIVATION_TIMEOUT_MS = 20000;
const MAX_TIMER_MS = 2147483647; // setTimeout clamps longer delays to 1 ms
let warnedInvalidBound = false;

export function activationBound(value) {
    if (value === undefined || value === null) return DEFAULT_ACTIVATION_TIMEOUT_MS;
    const n = typeof value === "string" && value.trim() === "" ? NaN : Number(value);
    if (Number.isFinite(n) && n > 0 && n <= MAX_TIMER_MS) return n;
    if (!warnedInvalidBound) {
        warnedInvalidBound = true;
        ß.ntc(`[projects] invalid PROJECT_ACTIVATION_TIMEOUT_MS ${JSON.stringify(String(value))} — using ${DEFAULT_ACTIVATION_TIMEOUT_MS} ms`);
    }
    return DEFAULT_ACTIVATION_TIMEOUT_MS;
}

// Scan PROJECTSDIR for *-project directories. Returns the names newly added to the registry.
async function scan(projectsdir) {
    const stat = await fs.stat(projectsdir);
    if (!stat.isDirectory()) throw new Error("Invalid projects dir: " + projectsdir);

    const dirs = await fs.readdir(projectsdir);
    const added = [];
    refused.clear();

    // Canonical, so a symlinked PROJECTSDIR cannot defeat the descendant check below.
    let realProjectsDir;
    try {
        realProjectsDir = await fs.realpath(projectsdir);
    } catch {
        realProjectsDir = path.resolve(projectsdir);
    }

    await Promise.all(
        dirs.map(async (d) => {
            if (!d.endsWith("-project") || projects.has(d)) return;
            const fullPath = `${projectsdir}/${d}`;
            let real;
            try {
                // stat (not lstat) so a symlinked *-project entry counts as a project.
                const dirStat = await fs.stat(fullPath);
                if (!dirStat.isDirectory()) {
                    refused.set(d, "not a directory");
                    return;
                }
                real = await fs.realpath(fullPath);
            } catch (err) {
                // vanished, dangling, or not even stat-able between readdir and stat
                refused.set(d, `cannot be read: ${err?.code || err?.message || err}`);
                return;
            }

            // A registered root becomes filesystem AUTHORITY: path validation admits anything under
            // it. Discovery follows symlinks, so an `evil-project` link would otherwise hand out
            // whatever it points at — /etc, /home, /var. Require the CANONICAL target to be a strict
            // descendant of the canonical PROJECTSDIR: auto-discovery may only ever admit directories
            // that live where projects live. An explicitly configured project (adopt()) is an
            // administrative act and is trusted separately.
            if (real !== realProjectsDir && !real.startsWith(realProjectsDir + path.sep)) {
                ß.ntc(`[projects] refusing ${d}: its target ${real} is outside ${realProjectsDir}`);
                // The client-facing reason leaves out where the link points.
                refused.set(d, `symlink target is outside ${projectsdir}`);
                return;
            }
            if (real === realProjectsDir) {
                ß.ntc(`[projects] refusing ${d}: its target is PROJECTSDIR itself`);
                refused.set(d, `symlink target is ${projectsdir} itself`);
                return;
            }

            projects.set(d, { root: fullPath, real, source: "discovered" });
            added.push(d);
        }),
    );

    return added;
}

export async function load({ projectsdir = ß.PROJECTSDIR } = {}) {
    try {
        await scan(projectsdir);
        if (projects.size < 1) {
            // A fresh standalone install has no *-project directories yet. That is a
            // serviceable empty state, not a broken one: directories become KNOWN at any
            // time via refresh() (home-page refresh / Add Workspace), so boot empty and
            // say how to proceed instead of crash-looping the servers threads.
            ß.ntc(`[projects] no projects found in ${projectsdir} — starting empty; create a <name>-project directory there and refresh (or restart) to adopt it`);
        }
    } catch (err) {
        đ(err);
    }
    return { projects: Object.fromEntries(projects) };
}

// Seed the registry from an explicit ß.PROJECTS config so `list()`/`getRoot()` answer the same way
// whether projects were configured or auto-discovered.
export function adopt(configured = {}) {
    for (const [name, details] of Object.entries(configured)) {
        if (!details?.root || projects.has(name)) continue;
        projects.set(name, { root: details.root, source: "configured" });
    }
}

// Activate one claimed project. The returned promise settles when the LOADER settles, however long
// that takes — so a caller that stopped waiting (runtime bound) still gets exactly one activation:
// the state moves out of `loading` here and nowhere else.
function activate(project, root, loader) {
    return (async () => {
        try {
            // Pass the PROVIDER, not a snapshot: this watcher outlives later discoveries, and a
            // captured array would leave it refusing symlinks into projects registered since.
            await loader({ project, root, projectRoots: roots });
        } catch (err) {
            setState(project, "discovered"); // leave it retryable by a later refresh
            pendingSince.delete(project);
            const message = `${err?.message || err}`;
            if (projects.has(project)) failures.set(project, message);
            if (projects.get(project)?.source === "configured") đ(err);
            else ß.ntc(`[projects] ${project} (${root}) could not be activated: ${message}`);
            return { ok: false, message };
        }
        setState(project, "active");
        failures.delete(project);
        pendingSince.delete(project);
        // Inverted edge (cycle break): announce the loaded project; workspaces + logs subscribe.
        // Its own try: the watcher is already running, so a subscriber error must not reset the
        // project to `discovered` — a later refresh would then start a second watcher for it.
        try {
            if (ß.hooks.projectLoaded) await ß.hooks.projectLoaded({ project, root });
        } catch (err) {
            đ(err);
        }
        return { ok: true };
    })();
}

const TIMED_OUT = Symbol("timed out");

// Start the file watcher for every known-but-unwatched project and announce it. Idempotent:
// calling it repeatedly is a no-op once everything is watched. Returns the names newly started.
//
// `timeoutMs` bounds the wait for EACH project. Omitted, the wait is unbounded — only the boot step
// calls it that way, so a large but healthy project is not failed at boot. Any value that is passed
// goes through activationBound(), so a runtime caller cannot switch the bound off with 0, "" or
// garbage. A project that outlives the bound stays `loading` (reported as activating) and becomes
// active by itself when its loader finishes.
//
// `strict` (boot) splits by source (owner decision sq-20a346c3): a configured (ß.PROJECTS) project
// that fails THROWS; an auto-discovered one that fails is a warning and stays retryable, unless
// discovery found projects and none of them activated, which still throws. Runtime discovery passes
// strict:false: one bad directory must not take down a running server.
//
// What strict actually proves: the initial recursive scan completed and the watcher process was
// spawned. It does NOT prove watches are established — that needs the readiness handshake the
// per-project watcher supervisor would own, which is deliberately out of scope here.
export async function ensureLoaded({ strict = false, timeoutMs } = {}) {
    const bound = timeoutMs === undefined ? null : activationBound(timeoutMs);
    const started = [];
    const configuredFailures = [];

    for (const [project, { root, source }] of projects) {
        const current = states.get(project);
        if (current === "loading" || current === "active") continue;
        // Claim it before awaiting, so two concurrent callers cannot both start a watcher for the
        // same project (which would double every inotify event for it). `loading` is deliberately
        // NOT `active`, so a project is never advertised while its activation is still in flight.
        setState(project, "loading");
        const activation = activate(project, root, this.loader);

        let outcome;
        if (bound === null) {
            outcome = await activation;
        } else {
            let timer;
            outcome = await Promise.race([
                activation,
                new Promise((resolve) => {
                    timer = setTimeout(() => resolve(TIMED_OUT), bound);
                }),
            ]);
            clearTimeout(timer);
        }

        if (outcome === TIMED_OUT) {
            pendingSince.set(project, Date.now());
            ß.ntc(`[projects] ${project} is still activating after ${bound} ms — continuing; it becomes available when its initial scan finishes`);
        } else if (outcome.ok) {
            started.push(project);
        } else if (source === "configured") {
            configuredFailures.push(`${project} (${root}): ${outcome.message}`);
        }
    }

    if (strict) {
        if (configuredFailures.length) throw new Error(`projects failed to initialize: ${configuredFailures.join("; ")}`);
        const discovered = Array.from(projects).filter(([, p]) => p.source === "discovered").map(([name]) => name);
        if (discovered.length && !discovered.some((p) => states.get(p) === "active")) {
            const reasons = discovered.map((p) => `${p}: ${failures.get(p) || state(p)}`);
            throw new Error(`projects failed to initialize: none of the ${discovered.length} discovered projects activated (${reasons.join("; ")})`);
        }
    }

    return started;
}

// Re-scan PROJECTSDIR and start watching anything new. This is what lets a *-project directory
// created after boot show up in the Add Workspace list without restarting codepad.
// Returns the names of projects that are now available and were not before.
export async function refresh({ projectsdir = ß.PROJECTSDIR, discover = !ß.PROJECTS, timeoutMs = ß.PROJECT_ACTIVATION_TIMEOUT_MS } = {}) {
    // Single-flight. Any authenticated socket can call this (the Add Workspace dialog fires it on
    // open), and a burst of clicks would otherwise stack full recursive scans of every new project.
    // Concurrent callers share one run and get the same answer.
    if (refreshInFlight) return refreshInFlight;

    refreshInFlight = (async () => {
        // With an explicit ß.PROJECTS config, auto-discovery is off by design — but a project that
        // failed to start earlier should still get another chance.
        if (discover) {
            try {
                await scan(projectsdir);
            } catch (err) {
                đ(err);
            }
        }
        // Always bounded: this promise is shared by every caller until it settles.
        return await ensureLoaded.call(this, { timeoutMs: activationBound(timeoutMs) });
    })();

    try {
        return await refreshInFlight;
    } finally {
        refreshInFlight = null;
    }
}

export default function () {
    return { projects: Object.fromEntries(projects) };
}

export function getRoot(project) {
    return (projects.get(project) || {}).root;
}

export function roots() {
    return Array.from(projects.values())
        .map((p) => p?.root)
        .filter(Boolean);
}

// Roots of ACTIVATED projects only — the set a path may be authorized against.
//
// Call this PER OPERATION, never once at socket or module initialization. Projects are discovered at
// runtime now, so a captured array goes stale the moment one appears: the project would show up in
// the picker, create a workspace and render its tree, yet every pad/toolbar/preview operation on an
// already-open connection would reject its files until the client reconnected or the thread
// restarted. It is also narrower than `roots()` on purpose — a project that failed to activate is
// registered but never initialized, and should not confer filesystem authority.
export function activeRoots() {
    return active()
        .map((p) => getRoot(p))
        .filter(Boolean);
}

// Every project the registry knows about, watched or not. Used for path-root computation, where a
// discovered-but-not-yet-watched root still has to resolve.
export function list() {
    return Array.from(projects.keys());
}

// Projects whose activation completed. This is what may be OFFERED to clients and what a workspace
// may be created for: discovery inserts a project BEFORE activation, and on a lenient runtime
// failure it stays known but uninitialized — advertising it would let someone open a workspace for a
// project that never loaded. See the state note above for what this does and does not guarantee.
export function active() {
    return Array.from(projects.keys()).filter((p) => states.get(p) === "active");
}

// Everything on disk that is NOT offered, with the reason: refused directory entries, projects whose
// last activation failed, and projects still activating after the runtime bound. Plain data, safe to
// send to clients.
export function problems() {
    const out = [];
    for (const [project, reason] of refused) out.push({ project, state: "refused", reason });
    for (const project of projects.keys()) {
        const s = states.get(project);
        if (s === "active") continue;
        if (s === "loading" && pendingSince.has(project)) {
            out.push({ project, state: "activating", reason: "still running its initial scan — refresh again shortly" });
        } else if (s !== "loading" && failures.has(project)) {
            out.push({ project, state: "failed", reason: failures.get(project) });
        }
    }
    return out;
}

// Remove a project from the REGISTRY only. It does NOT stop a running watcher, clear file entries,
// aliases, logs or workspaces — a real unload is a separate piece of work. Provided so a caller that
// registered a project itself (a selftest fixture, an operator correcting a mistaken directory) can
// take it back out without leaving a phantom root in `list()`, which feeds path validation.
export function forget(project) {
    states.delete(project);
    failures.delete(project);
    pendingSince.delete(project);
    return projects.delete(project);
}

// discovered | loading | active, or null when the project is unknown.
export function state(project) {
    if (!projects.has(project)) return null;
    return states.get(project) || "discovered";
}
