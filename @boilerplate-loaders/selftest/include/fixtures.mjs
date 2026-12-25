// @DOC Verified fixture lifecycle helper behind ß.selftest.fixtures() — tracked deletes, absence checks, marker sweeps, presweep
// Verified fixture lifecycle for tests that write into LIVE collections
// (2026-07-21 leak: a thread restart mid-suite terminates the process before
// any finally, so best-effort cleanup silently leaves fixture rows on
// production-visible views). The policy this helper enforces:
//   • every tracked deletion is attempted; failures are COLLECTED, never
//     swallowed (a silent catch would hide a genuine cleanup failure);
//   • every tracked id is asserted ABSENT afterwards;
//   • registered MARKER matches sweep for this test's distinctive fixture
//     fingerprints — strays from an earlier INTERRUPTED run are detected on
//     the next run, because no in-process cleanup survives termination.
//
//   const F = ß.selftest.fixtures();
//   F.marker(Missions, { title: { $regex: "^Selftest scale " } });
//   await F.presweep();          // optional: recover from an interrupted run
//   ...save fixture... F.track(Missions, id);
//   let testError = null;
//   try { ...test body... } catch (e) { testError = e; }
//   await F.conclude(testError);   // throws cleanup failures, but NEVER masks testError
//
// Ids are converted (string <-> BSON) by the id factory of @database-modules/document-id, which pushes it in
// through registerDocumentIds at its boot step 100: this loader names no database factory, so an application
// without a database loads it unchanged. A contract test on fake collections passes its own `ids`.
import { observer } from "./observation.mjs";

// Set-once holder: a second, different factory is a programming error; the identical one (a retry) is a no-op.
const documentIds = { id: null };
export function registerDocumentIds(id) {
    if (typeof id !== "function") throw new Error("ß.selftest.registerDocumentIds: an id factory (function) is required");
    if (documentIds.id !== null && documentIds.id !== id) throw new Error("ß.selftest fixtures are already wired to another id factory");
    documentIds.id = id;
}

export function fixtures({ ids } = {}) {
    const tracked = [];
    const markers = [];
    // Read at use, not at construction: a fixture tracker may be created before anything is tracked.
    const idOf = (value) => {
        const id = ids ?? documentIds.id;
        if (id === null) throw new Error("ß.selftest.fixtures(): no document-id factory registered — fixtures track database documents (@database-modules/document-id registers it)");
        return id(value);
    };

    async function deleteEach(Col, ids, failures) {
        for (const id of ids) {
            try {
                await Col().deleteOne({ _id: idOf(id).bson() });
            } catch (e) {
                failures.push(Col.collection() + "/" + id + " delete failed: " + e.message);
            }
        }
    }

    async function checkEach(Col, ids, failures) {
        for (const id of ids) {
            try {
                const doc = await Col().findOne({ _id: idOf(id).bson() }, { projection: { _id: 1 } });
                if (doc) failures.push(Col.collection() + "/" + id + " still present after cleanup");
            } catch (e) {
                failures.push(Col.collection() + "/" + id + " postcondition check failed: " + e.message);
            }
        }
    }

    // Batched: a test tracking a thousand rows used to pay two serial round trips per id. Deletes run in
    // reverse tracking order, one deleteMany per maximal run of consecutive ids of the same collection, so
    // the order BETWEEN collections is exactly the per-id order (children before the parents tracked
    // first). Decision: the cost is O(runs), not O(collections) — tracking that alternates between two
    // collections still takes one call per id, the price of keeping that order. The absence check needs no
    // order: one find($in) per collection. Either batch failing falls back to the per-id calls for its
    // ids, so every failure still names its id; a Col() without deleteMany (a stand-in) is per-id throughout.
    async function verify() {
        const failures = [];
        // A Col() that throws is not batched: the per-id path calls it inside its own try, so the failure is
        // collected per id and the remaining collections and the marker sweep still run.
        const batched = (Col) => {
            try {
                return typeof Col().deleteMany === "function";
            } catch {
                return false;
            }
        };
        const runs = [];
        for (const [Col, id] of [...tracked].reverse()) {
            const last = runs[runs.length - 1];
            if (last && last.Col === Col) last.ids.push(id);
            else runs.push({ Col, ids: [id] });
        }
        for (const { Col, ids } of runs) {
            if (!batched(Col)) {
                await deleteEach(Col, ids, failures);
                continue;
            }
            try {
                await Col().deleteMany({ _id: { $in: ids.map((id) => idOf(id).bson()) } });
            } catch {
                await deleteEach(Col, ids, failures);
            }
        }
        const groups = new Map();
        for (const [Col, id] of tracked) {
            if (!groups.has(Col)) groups.set(Col, []);
            groups.get(Col).push(id);
        }
        for (const [Col, ids] of groups) {
            if (!batched(Col)) {
                await checkEach(Col, ids, failures);
                continue;
            }
            let present;
            try {
                const docs = await Col()
                    .find({ _id: { $in: ids.map((id) => idOf(id).bson()) } })
                    .project({ _id: 1 })
                    .toArray();
                present = new Set(docs.map((doc) => idOf(doc._id).string()));
            } catch {
                await checkEach(Col, ids, failures);
                continue;
            }
            for (const id of ids) if (present.has(idOf(id).string())) failures.push(Col.collection() + "/" + id + " still present after cleanup");
        }
        for (const [Col, match] of markers) {
            try {
                // A FUNCTION marker resolves at verify time (after the tracked
                // deletes) — for relationship sweeps where the match depends on
                // other stray rows (e.g. devices referencing stale fixture
                // models). Returning null/undefined skips the sweep.
                const resolved = typeof match === "function" ? await match() : match;
                if (!resolved) continue;
                const stray = await Col().find(resolved).project({ _id: 1 }).toArray();
                for (const doc of stray) failures.push(Col.collection() + "/" + String(doc._id) + " matches a fixture marker (possibly from an earlier interrupted run)");
            } catch (e) {
                failures.push(Col.collection() + " marker sweep failed: " + e.message);
            }
        }
        observer.active?.verified(tracked);
        if (failures.length) observer.active?.uncleaned(tracked);
        return failures;
    }

    // A check that failed has not cleaned, also when the test catches the error.
    const reporting = (check) => async () => {
        try {
            return await check();
        } catch (error) {
            observer.active?.uncleaned(tracked);
            throw error;
        }
    };

    return {
        track(Col, id) {
            tracked.push([Col, String(id)]);
            observer.active?.track(tracked, Col, String(id));
        },
        // For a fixture removed through its own path first (the document API, whose removal also clears version
        // history and files): a row that path REFUSED must stay for a retry through it, since a raw delete would drop
        // the row and leave the rest behind. Untracked, conclude neither deletes nor asserts it; a marker still finds
        // it, and the caller reports the refusal.
        untrack(Col, id) {
            const before = tracked.length;
            for (let i = tracked.length - 1; i >= 0; i--) if (tracked[i][0] === Col && tracked[i][1] === String(id)) tracked.splice(i, 1);
            if (tracked.length < before) observer.active?.released(tracked);
        },
        marker(Col, match) {
            markers.push([Col, match]);
        },
        // Optional RECOVERY step, called at the START of a test body, after
        // the markers are registered and before the first fixture is
        // written. Detection alone (the marker sweep in `verify`) tells the
        // next run that a stray exists; it does not let that run reach
        // green. Where a fixture uses a FIXED name and the collection has a
        // unique index, the stray does not even reach the sweep — the first
        // fixture save collides and the suite reports a duplicate-value
        // error naming nothing actionable, permanently, until someone
        // deletes rows from the live database by hand (2026-08-18).
        //
        // Register the markers of children before those of their parents:
        // a collection in which a delete fails ends the presweep, so the
        // parents that lead the next run to the row that is left stay.
        //
        // `presweep()` deletes exactly what the registered markers match
        // and RETURNS what it removed (also logged), so an interrupted run
        // still leaves a visible trace. Only call it when every marker is
        // an unambiguous fixture fingerprint — that is the same condition
        // the marker itself is under, since a marker that can match a real
        // row already fails every clean run.
        presweep: reporting(async () => {
            // Resolve relationship markers before deleting their parent rows.
            // If discovery fails, nothing has been removed yet.
            const candidates = new Map();
            for (const [Col, match] of markers) {
                const resolved = typeof match === "function" ? await match() : match;
                if (!resolved) continue;
                const rows = await Col().find(resolved).project({ _id: 1 }).toArray();
                if (!candidates.has(Col)) candidates.set(Col, new Map());
                for (const row of rows) candidates.get(Col).set(idOf(row._id).string(), row._id);
            }
            const removed = [];
            const failures = [];
            for (const [Col, ids] of candidates) {
                for (const [id, bson] of ids) {
                    try {
                        await Col().deleteOne({ _id: bson });
                        if (await Col().findOne({ _id: bson })) throw new Error("Fixture row remains after presweep: " + Col.collection() + "/" + id);
                        removed.push(Col.collection() + "/" + id);
                    } catch (error) { failures.push(error); }
                }
                if (failures.length) break;
            }
            if (removed.length) ß.ntc("selftest: presweep removed " + removed.length + " stray fixture row(s) from an earlier interrupted run — " + removed.join(", "));
            if (failures.length) throw new AggregateError(failures, "Fixture presweep failed");
            return removed;
        }),
        verify: reporting(verify),
        // Cleanup failures are REPORTED but never mask a genuine test failure.
        async conclude(testError = null) {
            const failures = await reporting(verify)();
            if (testError) {
                if (failures.length) đ(new Error("fixture cleanup also failed: " + failures.join("; ")));
                throw testError;
            }
            if (failures.length) throw new Error("fixture cleanup failed: " + failures.join("; "));
        },
    };
}
