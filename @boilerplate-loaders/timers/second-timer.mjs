// @DOC Triggers hooks.second at start of each second
//
// See aligned-timer.mjs for the shared scheduling and concurrency policy.
import alignedTimer from "./aligned-timer.mjs";
import { nextSecond } from "./boundaries.mjs";

export default function secondTimer() {
    alignedTimer({
        name: "second",
        intervalMs: 1000,
        boundaryAfter: nextSecond,
        // @hook-optional(second) applications without per-second timers register no handler
        fn: (tickDate) => ß.hooks.second?.(tickDate),
    });
}
