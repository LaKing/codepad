// @DOC Triggers hooks.hour at start of each hour
//
// See aligned-timer.mjs for the shared scheduling and concurrency policy.
import alignedTimer from "./aligned-timer.mjs";
import { nextHour } from "./boundaries.mjs";

export default function hourTimer() {
    alignedTimer({
        name: "hour",
        intervalMs: 60 * 60 * 1000,
        boundaryAfter: nextHour,
        fn: (tickDate) => ß.hooks.hour?.(tickDate),
    });
}
