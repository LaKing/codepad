// @DOC Starts all periodic timer hooks
import alignedTimer from "./aligned-timer.mjs";
import * as boundaries from "./boundaries.mjs";
import secondTimer from "./second-timer.mjs";
import minuteTimer from "./minute-timer.mjs";
import hourTimer from "./hour-timer.mjs";
import dayTimer from "./day-timer.mjs";

export default async function timer() {
    secondTimer();
    minuteTimer();
    hourTimer();
    dayTimer();
    // The scheduler and the boundary rules, for the tester's selftest of them (a loader module holds no
    // selftest/: check-loader-selftest-dirs.mjs).
    return { alignedTimer, boundaries };
}
