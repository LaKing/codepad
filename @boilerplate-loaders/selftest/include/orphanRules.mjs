// @DOC Which test may start beside a timed-out test body that still runs (an orphan), and how long the run waits for one

// Called by execute() in ß.selftest.mjs around every test the scheduler hands it. The scheduler holds the gate
// (exclusive for a serial test or a serial module's group) while this waits, and releases it only when the
// wrapper returns (include/schedule.mjs), so a wait here keeps every other test from starting.
//
// R1  A timed-out exclusive test keeps the gate until its body settles, its grace ends or the run aborts.
// R2  An exclusive test starts only with no orphan alive: it waits (holding the gate) for the live orphans up
//     to their grace or the abort, then is a SKIP naming the one still alive.
// R3  While an EXCLUSIVE orphan is alive — before or after its grace, after an abort, from this run or an
//     earlier one — no test body starts on the registry. The serial test's swapped state may still be in
//     place; nothing proves otherwise until its body settles. A thread restart is the other way out.
// R4  A run that skipped tests because of an earlier run's orphan reports it as one FAIL, so it is never
//     green while it ran nothing; it takes and releases the lease as usual, never `(suite-busy)`.
// R5  A non-exclusive test may start beside a non-exclusive orphan: by the `serial` contract (module.md)
//     such a test changes nothing another test can observe across an await.

const age = (orphan) => Math.round((Date.now() - orphan.timedOutAt) / 1000) + "s";
const skip = (t, reason) => ({ test: t.key, skipped: true, reason, ms: 0 });

export function orphanRules({ orphans, runId, signal, serialModules }) {
    const foreign = new Set(); // earlier runs' orphans that made this run skip something (R4)
    const isExclusive = (t) => Boolean(t.serial) || serialModules.has(t.module);
    function recordBlockedBy(orphan) {
        if (orphan.runId !== runId) foreign.add(orphan);
    }

    // A skip entry when `t` must not start, or null — synchronously unless R2 has to wait (then a promise of the
    // same). Synchronous on purpose: a test body has always started in the same tick as run() was called, and
    // callers rely on it (selftest-cli/suite-ownership checks the body ran before its own next await).
    function before(t) {
        const quarantine = orphans.exclusiveAlive()[0];
        if (quarantine) {
            recordBlockedBy(quarantine);
            return skip(t, "not run: exclusive orphan " + quarantine.key + " still running (timed out " + age(quarantine) + " ago)");
        }
        if (!isExclusive(t) || orphans.alive().length === 0) return null;
        return orphans.wait(orphans.alive(), signal).then(() => {
            const still = orphans.alive()[0];
            if (!still) return null;
            recordBlockedBy(still);
            return skip(t, "not run: orphan " + still.key + " still running (timed out " + age(still) + " ago); an exclusive test cannot start beside it");
        });
    }

    // After `t` timed out and left `orphan`.
    async function after(t, orphan) {
        if (isExclusive(t) && orphans.isAlive(orphan)) await orphans.wait([orphan], signal);
    }

    // The R4 entry, or null.
    function verdict() {
        if (foreign.size === 0) return null;
        const names = [...foreign].map((o) => o.key + " (timed out " + age(o) + " ago)").join(", ");
        return {
            test: "(orphan-quarantine)",
            pass: false,
            ms: 0,
            error: "orphan(s) from an earlier run still running: " + names + "; tests were not started; restart the thread (ß.thread.restart) if it does not settle",
        };
    }

    return { before, after, verdict, isExclusive, recordBlockedBy };
}
