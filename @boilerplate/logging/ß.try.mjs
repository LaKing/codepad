// @DOC `ß.try(fn, ...args)` executes the fn(...args) in a try-catch block. On a catch, returns undefined, after logging the error.

import { format } from "util";
import { writeLine } from "./include/writeLine.mjs";
import { interruptionNotice, loggedInterruption } from "./include/shutdownInterruption.mjs";

const $RED = "\x1b[31m";
const $CLEAR = "\x1b[0m";

const extenders = [];
export function registerExtender(fn = () => {}) {
    extenders.push(fn);
}

function isObject(i) {
    return Object.prototype.toString.call(i) === "[object Object]";
}

function isFunction(i) {
    return Object.prototype.toString.call(i) === "[object Function]" || Object.prototype.toString.call(i) === "[object AsyncFunction]";
}

async function tryFunction(fn, ...args) {
    const context = isObject(this) && this !== ß ? this : {};
    try {
        return isFunction(fn) ? await fn.call(context, ...args) : await fn;
    } catch (err) {
        // A failure caused by this process's own shutdown close is one notice, not a red line, as in the logger
        // family (include/shutdownInterruption.mjs). Asked on the raw error, before any redaction below.
        const interrupted = loggedInterruption([err], ß.shutdown);
        if (interrupted !== null) {
            const confidential = typeof ß.confidential === "function" && ß.confidential.active();
            const line = interruptionNotice("try", interrupted, confidential);
            if (typeof ß.ntc === "function") ß.ntc.call(context, line);
            else writeLine(1, line);
            return;
        }
        // Confidential scope (ß.confidential): this is a logging primitive an action
        // handler below the RPC boundary can reach, and it wrote `err.message` and
        // the call's own arguments raw. Redaction is the OUTERMOST transform — before
        // the extenders, each of which is a sink in its own right — exactly as in
        // `include/makeLogger.mjs`. `args` is only reassigned here, in the catch, so
        // the invocation above still received the real values.
        let confidential = false;
        if (typeof ß.confidential === "function" && ß.confidential.active()) {
            confidential = true;
            args = ß.confidential.redact(args);
        }

        for (const extender of extenders) {
            const extra = extender.call(context, ...args);
            if (extra) args.push(extra);
        }

        // The context prefix is dropped rather than described: its VALUES are
        // whatever the calling module put on `this`.
        const pre = confidential ? ["[confidential]"] : Object.keys(context)
            .map((i) => [i + ":", context[i]])
            .flat();

        // `fn.name` is WRITABLE (`Object.defineProperty(fn, "name", { value: payload })`),
        // so the header is an argument-free route for payload text and inside the
        // scope it becomes one of this file's own two words.
        const is = confidential ? (isFunction(fn) ? "<function>" : "<promise>") : (isFunction(fn) ? fn.name : "Promise");
        const message = confidential ? ß.confidential.errorText(err) : err.message;
        // Selftest attribution (ß.selftestRoute): tagged, never diverted. This is a
        // RED fd-2 line and `verify.sh` fails a boot on those; moving one out of
        // `runtime/log/current/project.log` would hide a failure from the scanner. The tag is added
        // after the extenders have run on the unmodified arguments.
        const route = typeof ß.selftestRoute === "function" ? ß.selftestRoute() : false;
        const mark = route === false ? [] : ["test:", route.key];
        const line = format($RED, ß.THREAD_LOGGING_PREFIX || ß.THREAD, ...mark, ...pre, is, "✘", message, ...args, $CLEAR);
        writeLine(2, line);
    }
}

export default tryFunction;
