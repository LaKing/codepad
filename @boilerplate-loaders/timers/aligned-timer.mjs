// @DOC Aligned timer with single-runner skip policy
//
// Shared scheduler for second/minute/hour/day hooks. Each timer file is a
// thin wrapper that supplies its name, nominal interval, and boundary function.
//
// Policies:
//
//   0. **Nothing before the thread is ready.** A tick that fires while
//      ß.READY is false runs no hook: during boot the handlers are already
//      registered (hooks/ is wired at module load) while their module.mjs
//      and the boot steps (database, stores) have not run, and from the
//      moment the process starts leaving it schedules no new work. Handlers
//      therefore need no readiness guard of their own.
//
//   1. **Aligned scheduling.** Every tick targets a wall-clock boundary
//      (top of the next second/minute/hour/day), computed from the calendar
//      by `boundaryAfter(ms)` — never "interval ms after the last one": a
//      day is 23 or 25 hours long when the clock changes, and a fixed
//      24 h step would fire the day hook at 23:00 or 01:00 from then on.
//      After an event-loop stall (heap snapshot, GC pause, sync write) the
//      next boundary after NOW is taken, so missed boundaries are skipped
//      rather than burst-fired — that pattern amplifies pressure and masks
//      the original problem.
//
//   2. **Single-runner skip.** If the previous run is still in flight when
//      a new tick fires, we SKIP the new tick (do not queue) and count it.
//      Periodic systems that queue missed work turn slow I/O into a
//      backlog from which they never recover. Hooks that need every
//      event must own their own durable cursor rather than rely on
//      timer catch-up.
//
//   3. **Catch + log.** A throwing hook does not lose subsequent ticks —
//      the runner is wrapped in try/finally so the `running` guard
//      always releases, and errors are logged via `ß.error`.
//
//   4. **Slow-run watchdog.** If a single run takes > slowFactor × interval,
//      log a notice. This is observability only — we do NOT abort the work.
//      Promise.race + timeout cannot cancel underlying DB/RPC/file I/O; it
//      just releases the guard while the work continues, which makes
//      overlap worse, not better. Real cancellation would require an
//      AbortSignal threaded through every hook handler.
//
// `boundaryAfter(ms)` answers the first boundary strictly after `ms` (./boundaries.mjs). `intervalMs` is the
// nominal length, read by the slow-run watchdog only. `ready` is the admission test; the default is the
// thread's own readiness (core/shutdown.mjs defineReadiness: true from boot completion until leaving begins), and
// never in a persona thread (@boilerplate/core/thread-persona.mjs): the deployed persona thread owns the periodic work,
// and a session-scoped copy running its thread-scoped hooks (account deletions, orphan cleanups) would do it twice.
// Returns { stop }, for a selftest that drives a timer of its own.
export default function alignedTimer({ name, intervalMs, boundaryAfter, fn, slowFactor = 2, ready = () => ß.READY === true && ß.thread.persona() === ß.THREAD }) {
    let running = false;
    let stopped = false;
    let pending = null;
    let skippedSinceLastLog = 0;
    let lastSkipLogAt = 0;
    const SKIP_LOG_THROTTLE_MS = 60 * 1000;

    function schedule(after) {
        const scheduled = boundaryAfter(after);
        const tickDate = new Date(scheduled);

        pending = setTimeout(async () => {
            if (stopped) return;
            // Reschedule the next tick FIRST so cadence is preserved even
            // when we end up skipping this run. The single-runner guard
            // then decides whether to actually invoke the hook. The later of
            // the two: a timer may fire a moment before its wall-clock target,
            // and the boundary that just fired must not be scheduled again.
            schedule(Math.max(scheduled, Date.now()));

            if (!ready()) return;

            if (running) {
                skippedSinceLastLog++;
                const now2 = Date.now();
                if (now2 - lastSkipLogAt > SKIP_LOG_THROTTLE_MS) {
                    const tickWord = skippedSinceLastLog > 1 ? "ticks" : "tick";
                    ß.notice(name + ": skipped " + skippedSinceLastLog + " " + tickWord + " — previous run still in flight");
                    lastSkipLogAt = now2;
                    skippedSinceLastLog = 0;
                }
                return;
            }

            running = true;
            const runStart = Date.now();
            try {
                await ß.context.runAsSystem(() => fn(tickDate));
            } catch (e) {
                ß.error(name + ": hook threw:", e?.message || e);
            } finally {
                running = false;
                const elapsed = Date.now() - runStart;
                if (elapsed > intervalMs * slowFactor) {
                    ß.notice(name + ": run took " + elapsed + "ms (> " + slowFactor + "× " + intervalMs + "ms interval)");
                }
            }
        }, Math.max(0, scheduled - Date.now()));
    }

    schedule(Date.now());
    return {
        stop() {
            stopped = true;
            clearTimeout(pending);
        },
    };
}
