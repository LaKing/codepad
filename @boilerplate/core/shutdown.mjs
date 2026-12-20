// @DOC The per-process shutdown coordinator: a monotonic state — running → leaving → draining → closing → exited — with ONE absolute deadline split into phase budgets: admission and drain end closeReserveMs before it, so close always keeps its guaranteed share; each handler's budget ends a settle margin before its phase deadline, a handler that resolves with { pending } named what it cut off (a notice), one still running at the phase deadline broke its budget (an error). Leaving stops readiness: ß.READY is DERIVED (boot complete and state running, see defineReadiness), so leaving withdraws it without anything writing it; the admission phase stops accepting new HTTP/socket work and scheduled ticks; the drain phase lets admitted work finish while RPC replies and database connections stay available; the close phase closes RPC transports and database clients; then the process exits with the requested code. Every phase starts its handlers TOGETHER (a stuck handler consumes only its own wait, never the others' start), captures failures individually; a forced-exit timer at the deadline plus a small grace guarantees the exit. Duplicate requests coalesce; a signal during shutdown forces the exit at once.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createInterruptionRegistry } from "./shutdown-interruptions.mjs";
import * as print from "../logging/include/print.mjs";

// Read once from the shell file the launcher sources, so the two cannot drift.
export function readTiming(file = path.join(path.dirname(fileURLToPath(import.meta.url)), "shutdown-timing.sh")) {
    const values = {};
    for (const line of fs.readFileSync(file, "utf8").split("\n")) {
        const m = /^([A-Z_]+)=(\d+)\s*$/.exec(line.trim());
        if (m) values[m[1]] = Number(m[2]);
    }
    const need = (key) => {
        if (!Number.isInteger(values[key])) throw new Error("shutdown-timing.sh: missing " + key);
        return values[key];
    };
    const timing = {
        budgetMs: need("BP_SHUTDOWN_BUDGET_MS"),
        closeReserveMs: need("BP_SHUTDOWN_CLOSE_RESERVE_MS"),
        forceGraceMs: need("BP_SHUTDOWN_FORCE_GRACE_MS"),
        masterKillMs: need("BP_MASTER_KILL_MS"),
        launcherWaitS: need("BP_LAUNCHER_WAIT_S"),
        launcherChildGraceS: need("BP_LAUNCHER_CHILD_GRACE_S"),
        launcherConfirmS: need("BP_LAUNCHER_CONFIRM_S"),
        mongodbStopS: need("BP_MONGODB_STOP_S"),
        logDrainS: need("BP_LOG_DRAIN_S"),
        stopMarginS: need("BP_STOP_MARGIN_S"),
    };
    if (!(timing.closeReserveMs > 0 && timing.closeReserveMs < timing.budgetMs)) throw new Error("shutdown-timing.sh: the close reserve must be a positive share of the thread budget");
    if (timing.budgetMs + timing.forceGraceMs >= timing.masterKillMs)
        throw new Error("shutdown-timing.sh: the thread budget plus grace must stay under the master's SIGKILL floor");
    if (timing.launcherWaitS * 1000 < timing.masterKillMs) throw new Error("shutdown-timing.sh: the launcher must wait at least the master's SIGKILL floor");
    if (timing.stopMarginS < 1) throw new Error("shutdown-timing.sh: the unit's stop timeout needs a margin of at least 1 s over the launcher's worst case");
    return timing;
}
export const TIMING = readTiming();

// The unit's TimeoutStopSec (core/service-control.mjs). With KillMode=mixed systemd
// signals only the launcher and SIGKILLs the rest at this timeout, so it must cover the
// launcher's worst case as core/shutdown-runtime.sh walks it — master wait, confirm,
// child grace, confirm — then MongoDB's stop budget and the log drain, plus a margin.
export function stopTimeoutS(timing = TIMING) {
    return timing.launcherWaitS + timing.launcherConfirmS + timing.launcherChildGraceS + timing.launcherConfirmS + timing.mongodbStopS + timing.logDrainS + timing.stopMarginS;
}

export const PHASES = ["admission", "drain", "close"];
const PHASE_STATE = { admission: "leaving", drain: "draining", close: "closing" };
const STATES = ["running", "leaving", "draining", "closing", "exited"];
// A handler's budget ends this much (at most a quarter of the phase window) before the phase deadline, so a
// participant that polls or lingers up to its own deadline has resolved when the coordinator stops waiting.
const SETTLE_MARGIN_MS = 50;

// hooks(): { admission: [fn], drain: [fn], close: [fn] } — the hooks loader's
// `.active` lists (each fn carries `moduleContext`); register() adds
// programmatic handlers for code that lives outside a module (loaders, core).
export function createShutdownCoordinator({
    exit = (code) => process.exit(code),
    log = {},
    now = Date.now,
    budgetMs = TIMING.budgetMs,
    forceGraceMs = TIMING.forceGraceMs,
    // The close phase's guaranteed share, scaled with the budget so a short test budget keeps the proportions.
    // At least 1 ms: rounding must never turn a tiny budget's share into no share.
    closeReserveMs = Math.max(1, Math.round((budgetMs * TIMING.closeReserveMs) / TIMING.budgetMs)),
    hooks = () => ({}),
    onLeaving = () => {},
} = {}) {
    const notice = (m) => {
        try {
            (log.notice || (() => {}))(m);
        } catch {
            /* logging never throws here */
        }
    };
    const error = (m) => {
        try {
            (log.error || (() => {}))(m);
        } catch {
            /* idem */
        }
    };
    const registered = new Map(PHASES.map((phase) => [phase, new Map()]));
    let state = "running";
    let requested = null; // { code, reason, promise }
    let deadlineAt = null;
    let forceTimer = null;
    // "untracked" for a bare coordinator; defineReadiness moves it to "booting", markBooted to "booted".
    let boot = "untracked";
    // Refused, never clamped, like readTiming: a zero or negative reserve would silently switch off close's
    // guaranteed share, and one that eats the whole budget would leave admission and drain nothing.
    if (!(Number.isFinite(closeReserveMs) && closeReserveMs > 0 && closeReserveMs < budgetMs))
        throw new RangeError("shutdown: closeReserveMs must be a positive share of the budget (0 < " + closeReserveMs + " < " + budgetMs + ")");
    const reserveMs = closeReserveMs;

    function transition(next) {
        if (STATES.indexOf(next) <= STATES.indexOf(state)) throw new Error("shutdown state is monotonic: " + state + " → " + next);
        state = next;
    }
    function register(phase, name, fn) {
        if (!PHASES.includes(phase)) throw new Error("unknown shutdown phase " + phase);
        if (typeof fn !== "function") throw new TypeError("shutdown handler must be a function");
        registered.get(phase).set(name, fn);
        return () => registered.get(phase).delete(name);
    }
    function handlersFor(phase) {
        const list = [];
        for (const [name, fn] of registered.get(phase)) list.push({ name, fn, ctx: undefined });
        let hooked = [];
        try {
            hooked = hooks()?.[phase] || [];
        } catch (e) {
            error("shutdown: hook discovery failed for " + phase + ": " + (e?.message || e));
        }
        for (const fn of hooked) list.push({ name: fn.Hook?.()?.module ? fn.Hook().module + "/" + fn.Hook().file : fn.name || "hook", fn, ctx: fn.moduleContext });
        return list;
    }
    const remainingMs = () => (deadlineAt === null ? budgetMs : Math.max(0, deadlineAt - now()));

    // All handlers of a phase start together; the phase waits for them only until
    // its own deadline (admission and drain: the reserve before the deadline; close:
    // the deadline), and names what it abandons. Handlers see a budget that ends a
    // settle margin earlier, so honouring it is never mistaken for missing it.
    async function runPhase(phase) {
        const handlers = handlersFor(phase);
        if (handlers.length === 0) return;
        const phaseDeadlineAt = phase === "close" ? deadlineAt : deadlineAt - reserveMs;
        const window = Math.max(0, phaseDeadlineAt - now());
        const handlerDeadlineAt = phaseDeadlineAt - Math.min(SETTLE_MARGIN_MS, Math.floor(window / 4));
        const handlerRemainingMs = () => Math.max(0, handlerDeadlineAt - now());
        const pending = new Set(handlers.map((h) => h.name));
        const runs = handlers.map(({ name, fn, ctx }) =>
            Promise.resolve()
                .then(() => fn.call(ctx, { phase, remainingMs: handlerRemainingMs, deadlineAt: handlerDeadlineAt }))
                .then(
                    (result) => {
                        pending.delete(name);
                        // Work the participant itself cut off at its own deadline: expected under a bounded shutdown.
                        const items = Array.isArray(result?.pending) ? result.pending.filter(Boolean) : [];
                        if (items.length > 0) notice("shutdown: " + phase + ": " + name + " left unfinished work at its deadline: " + items.join("; "));
                    },
                    (e) => {
                        pending.delete(name);
                        error("shutdown: " + phase + " handler " + name + " failed: " + (e?.message || e));
                    },
                ),
        );
        // Ref'd deliberately: a process that has already closed everything else and
        // waits on a stuck handler must still reach its deadline and exit.
        let timer = null;
        const deadline = new Promise((resolve) => {
            timer = setTimeout(resolve, Math.max(0, phaseDeadlineAt - now()));
        });
        await Promise.race([Promise.all(runs), deadline]);
        if (timer !== null) clearTimeout(timer);
        if (pending.size > 0) error("shutdown: " + phase + " phase reached the deadline; abandoned: " + [...pending].join(", ") + " (did not resolve within its budget)");
    }

    async function sequence(code, reason) {
        deadlineAt = now() + budgetMs;
        forceTimer = setTimeout(() => {
            error("shutdown: forced exit at the deadline (" + reason + ")");
            finish(code);
        }, budgetMs + forceGraceMs);
        try {
            onLeaving();
        } catch (e) {
            error("shutdown: onLeaving failed: " + (e?.message || e));
        }
        notice("shutdown: leaving (" + reason + (boot === "booting" ? "; stopped during boot" : "") + ")");
        for (const phase of PHASES) {
            if (state === "exited") return;
            transition(PHASE_STATE[phase]);
            await runPhase(phase);
        }
        finish(code);
    }
    function finish(code) {
        if (state === "exited") return;
        state = "exited";
        if (forceTimer !== null) {
            clearTimeout(forceTimer);
            forceTimer = null;
        }
        exit(code);
    }

    const interruptions = createInterruptionRegistry({ state: () => state });
    return {
        state: () => state,
        remainingMs,
        register,
        classifyInterruption: interruptions.classifyInterruption,
        interruption: interruptions.interruption,
        bootStarted() {
            if (boot === "untracked") boot = "booting";
        },
        markBooted() {
            boot = "booted";
        },
        // Idempotent: the first request decides the code and reason; later ones
        // join its promise. Resolves when the process has been asked to exit.
        request(code = 0, reason = "requested") {
            if (requested !== null) return requested.promise;
            requested = {
                code,
                reason,
                promise: sequence(code, reason).catch((e) => {
                    error("shutdown sequence failed: " + (e?.message || e));
                    finish(code);
                }),
            };
            return requested.promise;
        },
        // A signal while running starts an ordinary shutdown; a signal while
        // already shutting down forces the exit now.
        signal(name) {
            if (state === "running") return this.request(0, name);
            if (state !== "exited") {
                error("shutdown: " + name + " during " + state + " — exiting now");
                finish(requested?.code ?? 0);
            }
            return requested?.promise ?? Promise.resolve();
        },
        force(code = requested?.code ?? 0) {
            finish(code);
        },
        requested: () => (requested ? { code: requested.code, reason: requested.reason } : null),
    };
}

// The thread's coordinator: handlers come from the hooks loader
// (hooks/shutdownAdmission|shutdownDrain|shutdownClose files) and from
// register(); logging through the thread's loggers once they exist. Readiness is
// not written here: defineReadiness derives it from this coordinator's state.
export function installShutdown(ß) {
    const coordinator = createShutdownCoordinator({
        log: { notice: (m) => (ß.notice || print.out)(m), error: (m) => (ß.error || print.error)(m) },
        hooks: () => ({
            admission: ß.hooks?.shutdownAdmission?.active || [],
            drain: ß.hooks?.shutdownDrain?.active || [],
            close: ß.hooks?.shutdownClose?.active || [],
        }),
    });
    return coordinator;
}

// ß.READY as a DERIVED, read-only accessor: true once boot has completed and
// only while the coordinator is still running — false during startup and from
// the moment leaving begins. Nothing writes it, so the post-boot seal (which
// locks data properties) has nothing to refuse: assigning ß.READY at runtime
// once made every shutdown log "onLeaving failed: Cannot assign to read only
// property 'READY'" and left readiness true for the whole shutdown. The
// accessor has no setter and is non-configurable, so it cannot be assigned,
// deleted or redefined either. Returns the one-shot boot-completion marker.
export function defineReadiness(ß, coordinator) {
    let booted = false;
    coordinator.bootStarted?.();
    Object.defineProperty(ß, "READY", {
        get: () => booted && coordinator.state() === "running",
        enumerable: true,
        configurable: false,
    });
    return function markBooted() {
        booted = true;
        coordinator.markBooted?.();
    };
}

// Published as ß.SHUTDOWN.MODULE_URL: a selftest's child process, which has no ß, imports this file from it.
export const MODULE_URL = import.meta.url;
