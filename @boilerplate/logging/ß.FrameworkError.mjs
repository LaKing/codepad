// @DOC Custom Error class with colored output and stack parsing
import { format } from "util";
import { writeLine } from "./include/writeLine.mjs";

const $CLEAR = "\x1b[0m";
const $RED = "\x1b[31m";


const extenders = [];
export function registerExtender(fn = () => {}) {
    extenders.push(fn);
}

class FrameworkError extends Error {
    constructor(message = "Error", o = {}, ...args) {
        super(message);
        // Honor the metadata param instead of ignoring it: o's keys
        // are assigned onto the instance so a catch site can branch on them; extra
        // args are included in the logged line.
        if (o && typeof o === "object") Object.assign(this, o);
        this.name = "FrameworkError";

        // Confidential scope (ß.confidential): constructing a FrameworkError WRITES a
        // line, so the constructor is a logging sink reachable from any handler below
        // the RPC boundary, and `message` there is routinely composed from the payload.
        // Inside the scope the message becomes a literal headline and the arguments
        // become descriptors. `this.stack` is suppressed with them — its first line is
        // "FrameworkError: <message>", so printing it would put the message back — and
        // the frames written instead come from an Error constructed here with NO
        // message, whose header line is dropped. The exception itself still carries the
        // real message to whoever catches it: this governs the log, not the throw.
        const confidential = typeof ß.confidential === "function" && ß.confidential.active();
        // Selftest attribution (ß.selftestRoute): tagged, never diverted — this is a
        // RED fd-2 line, and `verify.sh` fails a boot on those.
        const route = typeof ß.selftestRoute === "function" ? ß.selftestRoute() : false;
        const mark = route === false ? [] : ["test:", route.key];
        if (confidential) {
            writeLine(2, format($RED, ...mark, "<FrameworkError — message withheld: confidential scope>", ...ß.confidential.redact(args), $CLEAR));
            if (ß.DEV || ß.DEBUG) writeLine(2, (new Error().stack || "").split("\n").slice(1).join("\n"));
            return;
        }

        writeLine(2, format($RED, ...mark, message, ...args, $CLEAR));
        if (ß.DEV || ß.DEBUG) writeLine(2, this.stack);
    }
}

export default FrameworkError;
