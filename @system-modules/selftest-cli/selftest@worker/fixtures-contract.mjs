// @DOC Contract test for ß.selftest.fixtures() itself, on FAKE collections (no
// database): reverse deletion order, deletion-error aggregation (other deletes
// still attempted), still-present postconditions, static + function-valued stale-
// marker detection (null skips the sweep), preservation of the original test error
// by conclude() (cleanup failures đ-logged, never masking), conclude() throwing on
// cleanup failures alone, and the clean happy path.
//
// Policy classification: this is the helper's OWN contract test — it must call
// verify() directly and ASSERT the returned failure lists (conclude would throw
// them), and it reuses block-scoped tracker names across independent cases; the
// syntactic usage validator intentionally rejects both patterns in ordinary tests.
import { randomUUID } from "node:crypto";

export const fixtureLifecycle = "fake in-memory collections only — the helper contract test asserts verify() failure lists directly and reuses block-scoped tracker names by design";

// A fake id factory with the shape of ß.id, passed to every tracker: the helper's contract is independent of
// document ids, and this module names no database factory. A "BSON" id is the string with a prefix.
const ids = (value) => ({ bson: () => "bson:" + String(value).replace(/^bson:/, ""), string: () => String(value).replace(/^bson:/, "") });
const fixtures = () => ß.selftest.fixtures({ ids });

export default async function () {
    const mint = () => randomUUID();

    function fakeCollection(name, behavior = {}) {
        const rows = new Set();
        const ops = [];
        const Col = () => ({
            deleteOne: async ({ _id }) => {
                const key = ids(_id).string();
                ops.push("delete:" + key);
                if (behavior.deleteThrows === key) throw new Error("boom-delete");
                rows.delete(key);
                return { deletedCount: 1 };
            },
            findOne: async ({ _id }) => {
                const key = ids(_id).string();
                if (behavior.zombie === key) return { _id: key };
                return rows.has(key) ? { _id: key } : null;
            },
            find: () => ({ project: () => ({ toArray: async () => behavior.strays || [] }) }),
        });
        Col.collection = () => name;
        Col.rows = rows;
        Col.ops = ops;
        return Col;
    }

    // 1. Happy path + REVERSE deletion order.
    {
        const Col = fakeCollection("alpha");
        const F = fixtures();
        const [a, b, c] = [mint(), mint(), mint()];
        for (const id of [a, b, c]) {
            Col.rows.add(id);
            F.track(Col, id);
        }
        const failures = await F.verify();
        if (failures.length !== 0) throw new Error("happy path must report no failures: " + failures.join("; "));
        if (Col.rows.size !== 0) throw new Error("happy path must delete every tracked row");
        const order = Col.ops.join(",");
        const expected = ["delete:" + c, "delete:" + b, "delete:" + a].join(",");
        if (order !== expected) throw new Error("deletion must run in REVERSE tracking order, got " + order);
    }

    // 2. Deletion-error aggregation — the failing delete is reported, the others
    //    still run, and the undeleted row also trips the still-present postcondition.
    {
        const [a, b, c] = [mint(), mint(), mint()];
        const Col = fakeCollection("beta", { deleteThrows: b });
        const F = fixtures();
        for (const id of [a, b, c]) {
            Col.rows.add(id);
            F.track(Col, id);
        }
        const failures = await F.verify();
        if (!failures.some((f) => f.includes(b) && f.includes("delete failed"))) throw new Error("the throwing delete must be reported: " + failures.join("; "));
        if (!failures.some((f) => f.includes(b) && f.includes("still present"))) throw new Error("the undeleted row must trip the postcondition: " + failures.join("; "));
        if (Col.rows.has(a) || Col.rows.has(c)) throw new Error("a deletion error must not stop the remaining deletes");
        if (failures.length !== 2) throw new Error("expected exactly the two b-failures, got: " + failures.join("; "));
    }

    // 3. Still-present postcondition without a delete error (zombie row).
    {
        const a = mint();
        const Col = fakeCollection("gamma", { zombie: a });
        const F = fixtures();
        Col.rows.add(a);
        F.track(Col, a);
        const failures = await F.verify();
        if (failures.length !== 1 || !failures[0].includes("still present")) throw new Error("a row surviving its delete must be reported still present: " + failures.join("; "));
    }

    // 3b. untrack(): a row its own removal path refused stays for a retry through that path — never deleted raw, never
    //     asserted absent — while the other tracked rows go as before.
    {
        const [a, b] = [mint(), mint()];
        const Col = fakeCollection("gamma2");
        const F = fixtures();
        for (const id of [a, b]) {
            Col.rows.add(id);
            F.track(Col, id);
        }
        F.untrack(Col, b);
        const failures = await F.verify();
        if (failures.length !== 0) throw new Error("an untracked row must not be reported by the tracked checks: " + failures.join("; "));
        if (!Col.rows.has(b) || Col.ops.includes("delete:" + b)) throw new Error("an untracked row must not be deleted");
        if (Col.rows.has(a)) throw new Error("the rows still tracked must be deleted");
    }

    // 4. Stale-marker detection — static match, function match, and null-skip.
    {
        const strayId = mint();
        const Col = fakeCollection("delta", { strays: [{ _id: strayId }] });
        const F = fixtures();
        F.marker(Col, { name: /x/ });
        const failures = await F.verify();
        if (failures.length !== 1 || !failures[0].includes(strayId) || !failures[0].includes("fixture marker")) throw new Error("a static marker stray must be reported: " + failures.join("; "));

        const F2 = fixtures();
        F2.marker(Col, async () => ({ anything: true }));
        const f2 = await F2.verify();
        if (f2.length !== 1) throw new Error("a function marker resolving to a match must sweep: " + f2.join("; "));

        const F3 = fixtures();
        F3.marker(Col, async () => null);
        const f3 = await F3.verify();
        if (f3.length !== 0) throw new Error("a function marker resolving to null must skip the sweep: " + f3.join("; "));
    }

    // 5. conclude(): the ORIGINAL test error always wins; cleanup failures are
    //    đ-logged alongside (captured here), and alone they throw themselves.
    {
        const a = mint();
        const Col = fakeCollection("epsilon", { zombie: a });
        const F = fixtures();
        Col.rows.add(a);
        F.track(Col, a);
        const original = new Error("original-test-failure");
        const { errors } = await ß.selftest.captureErrors(async () => {
            let thrown = null;
            try {
                await F.conclude(original);
            } catch (e) {
                thrown = e;
            }
            if (thrown !== original) throw new Error("conclude must rethrow the ORIGINAL test error, got: " + (thrown && thrown.message));
        });
        if (!errors.some((e) => String(e.error?.message || "").includes("fixture cleanup also failed"))) {
            throw new Error("conclude must đ-log the cleanup failure alongside the original error");
        }

        const F2 = fixtures();
        const b = mint();
        const Col2 = fakeCollection("zeta", { zombie: b });
        Col2.rows.add(b);
        F2.track(Col2, b);
        let cleanupThrow = null;
        try {
            await F2.conclude(null);
        } catch (e) {
            cleanupThrow = e;
        }
        if (!cleanupThrow || !cleanupThrow.message.includes("fixture cleanup failed")) throw new Error("conclude without a test error must throw the cleanup failures");
    }

    // 6. The BATCHED path (a Col() with deleteMany, as the raw driver collection has): one deleteMany per
    //    consecutive same-collection run in reverse order, one find($in) per collection, and per-id
    //    fallbacks on a batch error so every failure still names its id.
    function batchCollection(name, behavior = {}) {
        const rows = new Set();
        const ops = [];
        const keysOf = (filter) => filter._id.$in.map((value) => ids(value).string());
        const Col = () => ({
            deleteMany: async (filter) => {
                const keys = keysOf(filter);
                ops.push(name + ":deleteMany:" + keys.join("+"));
                if (behavior.deleteManyThrows) throw new Error("boom-deleteMany");
                for (const key of keys) if (behavior.undeletable !== key) rows.delete(key);
                return { deletedCount: keys.length };
            },
            deleteOne: async ({ _id }) => {
                const key = ids(_id).string();
                ops.push(name + ":deleteOne:" + key);
                if (behavior.undeletable === key) throw new Error("boom-delete");
                rows.delete(key);
                return { deletedCount: 1 };
            },
            find: (filter) => ({
                project: () => ({
                    toArray: async () => {
                        if (!filter._id?.$in) return behavior.strays || [];
                        if (behavior.findThrows) throw new Error("boom-find");
                        return keysOf(filter)
                            .filter((key) => rows.has(key) || behavior.zombie === key)
                            .map((key) => ({ _id: "bson:" + key }));
                    },
                }),
            }),
            findOne: async ({ _id }) => {
                const key = ids(_id).string();
                ops.push(name + ":findOne:" + key);
                return rows.has(key) || behavior.zombie === key ? { _id: key } : null;
            },
        });
        Col.collection = () => name;
        Col.rows = rows;
        Col.ops = ops;
        return Col;
    }
    {
        // All deleted; tracking A1, B1, A2 deletes A[A2], B[B1], A[A1] — the cross-collection order kept.
        const A = batchCollection("alpha");
        const B = batchCollection("beta");
        const [a1, b1, a2] = [mint(), mint(), mint()];
        const F = fixtures();
        for (const [Col, id] of [[A, a1], [B, b1], [A, a2]]) {
            Col.rows.add(id);
            F.track(Col, id);
        }
        const failures = await F.verify();
        if (failures.length !== 0) throw new Error("batched happy path must report no failures: " + failures.join("; "));
        if (A.rows.size || B.rows.size) throw new Error("batched happy path must delete every tracked row");
        const deletes = [...A.ops, ...B.ops].filter((op) => op.includes(":delete"));
        if (A.ops.join(",") !== ["alpha:deleteMany:" + a2, "alpha:deleteMany:" + a1].join(",") || B.ops.join(",") !== "beta:deleteMany:" + b1 || deletes.length !== 3) {
            throw new Error("batched deletes must follow consecutive reverse runs, got " + [...A.ops, ...B.ops].join(","));
        }
    }
    {
        // deleteMany throws: per-id fallback, the undeletable id named for both its delete and its presence.
        const [a, b, c] = [mint(), mint(), mint()];
        const Col = batchCollection("gamma", { deleteManyThrows: true, undeletable: b });
        const F = fixtures();
        for (const id of [a, b, c]) {
            Col.rows.add(id);
            F.track(Col, id);
        }
        const failures = await F.verify();
        if (failures.length !== 2 || !failures.some((f) => f.includes(b) && f.includes("delete failed")) || !failures.some((f) => f.includes(b) && f.includes("still present"))) {
            throw new Error("a failed batch delete must fall back per id and name exactly the undeletable id: " + failures.join("; "));
        }
        if (Col.rows.has(a) || Col.rows.has(c)) throw new Error("the per-id fallback must still delete the other rows");
    }
    {
        // A reappearing (zombie) id is named by the batched absence check; with find throwing, by the per-id one.
        const [a, b] = [mint(), mint()];
        const Col = batchCollection("delta", { zombie: b });
        const F = fixtures();
        for (const id of [a, b]) {
            Col.rows.add(id);
            F.track(Col, id);
        }
        const failures = await F.verify();
        if (failures.length !== 1 || !failures[0].includes(b) || !failures[0].includes("still present")) throw new Error("the batched check must name the zombie: " + failures.join("; "));
        if (Col.ops.some((op) => op.includes(":findOne:"))) throw new Error("the batched check must not fall back without an error: " + Col.ops.join(","));

        const Col2 = batchCollection("epsilon", { zombie: b, findThrows: true });
        const F2 = fixtures();
        for (const id of [a, b]) {
            Col2.rows.add(id);
            F2.track(Col2, id);
        }
        const f2 = await F2.verify();
        if (f2.length !== 1 || !f2[0].includes(b) || !f2[0].includes("still present")) throw new Error("a failed batch check must fall back per id and name the zombie: " + f2.join("; "));
    }
    {
        // A collection whose resolution THROWS: its ids fail per id, the other collection is still deleted, the
        // marker is still swept, and conclude(original) rethrows the original error.
        const setup = () => {
            const A = batchCollection("eta", { strays: [{ _id: "eta-stray" }] });
            const Down = () => {
                throw new Error("collection unavailable");
            };
            Down.collection = () => "down";
            const [a, b] = [mint(), mint()];
            const F = fixtures();
            A.rows.add(a);
            F.track(A, a);
            F.track(Down, b);
            F.marker(A, { name: /x/ });
            return { A, F, b };
        };
        const { A, F, b } = setup();
        const failures = await F.verify();
        if (A.rows.size !== 0) throw new Error("a throwing collection must not stop the other collection's deletes");
        if (!failures.some((f) => f.includes("down/" + b) && f.includes("delete failed"))) throw new Error("the throwing collection's delete must be reported per id: " + failures.join("; "));
        if (!failures.some((f) => f.includes("down/" + b) && f.includes("postcondition check failed"))) throw new Error("the throwing collection's check must be reported per id: " + failures.join("; "));
        if (!failures.some((f) => f.includes("eta-stray") && f.includes("fixture marker"))) throw new Error("the marker sweep must still run: " + failures.join("; "));

        const second = setup();
        const original = new Error("original-test-failure");
        let thrown = null;
        await ß.selftest.captureErrors(async () => {
            try {
                await second.F.conclude(original);
            } catch (e) {
                thrown = e;
            }
        });
        if (thrown !== original) throw new Error("conclude must rethrow the ORIGINAL error when a collection cannot be resolved, got: " + (thrown && thrown.message));
    }
    {
        // The marker sweep is unchanged on a batched collection.
        const strayId = mint();
        const Col = batchCollection("zeta", { strays: [{ _id: strayId }] });
        const F = fixtures();
        F.marker(Col, { name: /x/ });
        const failures = await F.verify();
        if (failures.length !== 1 || !failures[0].includes(strayId) || !failures[0].includes("fixture marker")) throw new Error("a batched collection's marker stray must be reported: " + failures.join("; "));
    }
}
