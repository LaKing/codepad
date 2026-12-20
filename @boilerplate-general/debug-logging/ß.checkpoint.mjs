// @DOC Logs gray-colored checkpoint messages with thread prefix
import { format } from "node:util";
import { out } from "./include/print.mjs";

const $GRAY = "\x1b[90m";
const $CLEAR = "\x1b[0m";

const log = function log(...args) {
    // Confidential scope (ß.confidential): one more sink in the closed set — see
    // `@boilerplate-general/ambient-context/ß.confidential.mjs`.
    if (typeof ß.confidential === "function" && ß.confidential.active()) args = ß.confidential.redact(args);
    // Selftest attribution (ß.selftestRoute): a console sink is TAGGED, never
    // diverted. Its stream is the process log, which `verify.sh` scans and a
    // developer watches; moving a subset of it into a file would break the
    // ordering that makes a trace readable. The tag is what makes a
    // test-produced line tellable from an operational one.
    const route = ß.selftestRoute();
    const mark = route === false ? [] : ["test:", route.key];
    out(format($GRAY, ß.THREAD_LOGGING_PREFIX, ...mark, ...args, $CLEAR));
};

export default log;
