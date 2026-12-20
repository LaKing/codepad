# timers - Wall-clock-aligned second/minute/hour/day hook triggers

Fires the `ß.hooks.second`, `ß.hooks.minute`, `ß.hooks.hour` and `ß.hooks.day` hook chains at the top of each wall-clock second, minute, hour and day (local time — the day hook fires at local midnight) on every thread. Modules register timer work by creating `hooks/second.mjs`, `hooks/minute.mjs`, `hooks/hour.mjs` or `hooks/day.mjs` (standard hooks loader convention — see the hooks module).

## Contracts

All four timers share `aligned-timer.mjs`, which enforces:

- **Nothing in a persona thread.** A persona thread (`@boilerplate/core/thread-persona.mjs`, the vite-hmr session backend) loads its persona's `hooks@<thread>/` too, but its timers run no hook: the deployed persona thread owns that work, and a second, session-scoped copy would run thread-scoped jobs (account deletions, orphan cleanups) twice. A timer a selftest drives with its own `ready` is unaffected.
- **Nothing before the thread is ready.** A tick that fires while `ß.READY` is false runs no hook. During boot the handlers are already registered (the hooks loader wires them at module load) while their `module.mjs` and the boot steps have not run; from the moment the process starts leaving, no new work is scheduled. A handler needs no readiness guard of its own.
- **Aligned scheduling, skip-missed.** Each tick targets a wall-clock boundary (top of the next second/minute/hour/day), computed from the calendar (`boundaries.mjs`), not "interval ms after the last one": the day hook fires at local midnight also after a clock change, when a day is 23 or 25 hours long. After an event-loop stall the next boundary after now is taken; the missed ones are dropped — there is no catch-up burst.
- **Single-runner skip.** The previous tick's hook chain is fully awaited. If it is still in flight when the next boundary arrives, the new tick is skipped (not queued), counted, and reported via `ß.notice` at most once per minute.
- **Two-layer error containment.** Each individual handler is caught inside the hooks aggregate (logged via `đ`), so one throwing handler does not abort its siblings; the timer additionally wraps the whole chain in try/catch (logged via `ß.error`) and releases the `running` guard in `finally`. A bad hook degrades to a log line, never a stuck timer.
- **Slow-run watchdog.** A run exceeding `slowFactor × interval` (default 2×) logs a `ß.notice`. Observability only — the work is never aborted, because `Promise.race` + timeout cannot cancel underlying DB/RPC/file I/O; releasing the guard while work continues would make overlap worse.
- **System context.** Hooks execute inside `ß.context.runAsSystem(...)`, so database operations in timer hooks are not subject to collection-level permission checks.
- **Tick argument.** Handlers receive the scheduled boundary as a `Date` — the nominal wall-clock time of the tick, not the time the handler actually started.

Handlers registered for the same hook are awaited in sequence (hooks loader contract), so the single-runner guard covers the entire chain.

`module.mjs` returns `alignedTimer` and `boundaries` on this loader's module context, for the tester's `selftest@worker/timer-scheduling` (a loader module holds no `selftest/`).

## Pitfalls

- **Return a real promise.** `list.forEach(async x => ...)` returns synchronously, so the inner work escapes the single-runner guard and overlaps freely. Use `for...of` with `await`, or collect promises and `await Promise.allSettled(...)`. Likewise, don't fire-and-forget background work from a timer hook unless it is idempotent and documented.
- **Skipped ticks are gone.** Both stall-skipping and single-runner skipping drop ticks permanently. A hook that must process every interval needs its own durable cursor (e.g. "process everything since the last stored timestamp") rather than relying on tick delivery.
- **Every thread runs its own timers.** A plain `hooks/day.mjs` in a module loaded on N threads runs N times per day. Scope it to one thread with a filename suffix (`hooks/day@worker.mjs`) or a role directory (`hooks@servers/day.mjs`).
