// @DOC `ß.bootlog()` logs boot progress when BOOT_LOG is enabled
// Enable with BOOT_LOG=true in .env or pass BOOT_LOG: true in starter options.
// No-op otherwise — zero overhead in production.

import { format } from "util";
import { writeLine } from "./include/writeLine.mjs";

const $DIM = "\x1b[2m";
const $CLEAR = "\x1b[0m";

let bootlog;

if (!ß.BOOT_LOG) bootlog = () => {};
else {
    const t0 = Math.floor(process.uptime() * 1000);
    bootlog = function (...args) {
        // Confidential scope (ß.confidential): boot is not where a payload normally
        // arrives, but this is a global sink and the closed set is only closed if it
        // has no exceptions.
        if (typeof ß.confidential === "function" && ß.confidential.active()) args = ß.confidential.redact(args);
        // Selftest attribution (ß.selftestRoute): TAGGED IN PLACE, and this one
        // needs its fd stated rather than assumed. `writeLine(1, …)` is fd 1 —
        // `runtime/log/current/project.log`, the same stream the eight makeLogger loggers write, so
        // this is NOT a sink with a file of its own. It is still not diverted: a
        // BOOT_LOG trace is a sequence whose value is the ORDER of its lines, and
        // pulling a subset into another file would break exactly that. It is also
        // a no-op unless the operator sets BOOT_LOG, and boot runs before the
        // tester by construction, so the scope-active case is rare rather than
        // impossible (a boot step reached from a test's RPC). The fail direction is
        // one extra line in project.log — noise, never silence.
        const route = typeof ß.selftestRoute === "function" ? ß.selftestRoute() : false;
        const mark = route === false ? [] : ["test:", route.key];
        const ms = Math.floor(process.uptime() * 1000) - t0;
        const line = format($DIM, ß.THREAD_LOGGING_PREFIX || ß.THREAD, ...mark, ms + "ms", "boot ➤", ...args, $CLEAR);
        writeLine(1, line);
    };
}

export default bootlog;
