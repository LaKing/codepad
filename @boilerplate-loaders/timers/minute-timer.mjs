// @DOC Triggers hooks.minute at start of each minute
//
// See aligned-timer.mjs for the shared scheduling and concurrency policy.
import alignedTimer from "./aligned-timer.mjs";
import { nextMinute } from "./boundaries.mjs";

export default function minuteTimer() {
    alignedTimer({
        name: "minute",
        intervalMs: 60 * 1000,
        boundaryAfter: nextMinute,
        fn: (tickDate) => ß.hooks.minute?.(tickDate),
    });
}
