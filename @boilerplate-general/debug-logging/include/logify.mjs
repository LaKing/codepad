// @DOC Formats log output with colors and clickable file links
import * as path from "path";
import * as util from "util";
const eol = "\n";

import * as ansi from "./ansi.mjs";
const LENGTH_LIMIT = 10000;

function isObject(i) {
    return Object.prototype.toString.call(i) === "[object Object]";
}


export function argumenter(args) {
    let log = "";

    function processArg(arg) {
        if (arg === undefined) return (log += "┠ undefined" + eol);
        if (arg === null) return (log += "┠ null" + eol);

        if (typeof arg.hasOwnProperty === "function") if (Object.prototype.hasOwnProperty.call(arg, "toString")) return (log += "┠── toString ═  " + arg.toString() + eol);

        if (!isObject(arg)) return (log += "┠─ " + util.inspect(arg) + eol);

        const txt = util.inspect(arg, { depth: Infinity });

        if (txt.length <= LENGTH_LIMIT) return (log += "┠── " + txt + eol);

        const filename = `arg-${process.hrtime.bigint()}`;
        log += "┠─── " + ansi.getFileHref(path.join(ß.CWD, ß.BPLOG, filename + ".log")) + eol;
        ß.epilog(filename, arg);
    }

    for (const arg of args) processArg(arg);
    return log;
}
