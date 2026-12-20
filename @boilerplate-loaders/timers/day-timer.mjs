// @DOC Triggers hooks.day at start of each day
//
// See aligned-timer.mjs for the shared scheduling and concurrency policy.
import alignedTimer from "./aligned-timer.mjs";
import { nextDay } from "./boundaries.mjs";

export default function dayTimer() {
    alignedTimer({
        name: "day",
        intervalMs: 24 * 60 * 60 * 1000,
        boundaryAfter: nextDay,
        fn: (tickDate) => ß.hooks.day?.(tickDate),
    });
}
