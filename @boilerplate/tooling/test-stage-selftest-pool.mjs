// @DOC Regression cases for stage-selftest-pool.mjs. Run with test-stage-selftest-replies.mjs. The barriers prove overlap and cleanup without comparing machine-dependent times.
import assert from "node:assert/strict";
import { described, together } from "./stage-selftest-pool.mjs";

export const poolCases = {
    async orderedProbes() {
        for (const jobs of [1, 2, 4]) {
            const order = [];
            let active = 0;
            let peak = 0;
            const threads = Array.from({ length: 7 }, (_, index) => ({
                index,
                async describe() {
                    peak = Math.max(peak, ++active);
                    await Promise.resolve();
                    active--;
                    if (index === 1 && !order.length) return "absent";
                    return index === 5 ? "lost" : "running";
                },
            }));
            for await (const { thread, state } of described(threads, jobs, {})) {
                assert.equal(active, 0);
                assert.equal(state, thread.index === 5 ? "lost" : "running");
                order.push(thread.index);
                await Promise.resolve();
            }
            assert.deepEqual(order, [0, 1, 2, 3, 4, 5, 6]);
            assert.equal(peak, jobs);
        }
    },
    async probeStop() {
        const ctx = {};
        const seen = [];
        const threads = [1, 2, 3].map((id) => ({
            async describe() {
                seen.push(id);
                await Promise.resolve();
                ctx.cancelled = true;
                return "running";
            },
        }));
        for await (const item of described(threads, 2, ctx)) assert.fail("request after cancellation: " + item.thread);
        assert.deepEqual(seen, [1, 2]);
    },
    async poolDrain() {
        const events = [];
        const run = together(["fail", "active", "queued"], 2, async (id) => {
            events.push(id);
            if (id === "fail") throw new Error("malformed reply");
            await new Promise((resolve) => setImmediate(resolve));
            events.push("ended");
        });
        await assert.rejects(run, /malformed reply/);
        assert.deepEqual(events, ["fail", "active", "ended"]);
    },
};
