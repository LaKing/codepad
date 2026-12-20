// @DOC The undefined-guard behind ß.impose and ß.imposed: an undefined argument is a dependency that is not there, reported with the call site and the argument's position, and the process ends with exit 107.
import * as ansi from "./ansi.mjs";
import * as parser from "./error-stack-parser.mjs";
import { reportFailure } from "./fault-box.mjs";
import { lastWords, patiently, trace } from "./print.mjs";

const RED = "\x1b[31m";
const CLEAR = "\x1b[0m";

// depth: which frame above the guard is the call site to report. 1 is the guard's caller (ß.impose). 2 is one
// further (ß.imposed): `this.impose()` in a module reaches the guard through the module context's own wrapper
// (@boilerplate/core/module-manager.mjs), and the site worth naming is the module file.
export function imposition(depth) {
    return function impose(...elements) {
        const missing = elements.findIndex((element) => element === undefined);
        if (missing === -1) return elements[0];

        // The exit does not depend on the report: a missing dependency must not be survived because naming it failed.
        try {
            let box = RED + "┏━━━ Imposition Error! " + ß.THREAD + " " + new Date().toLocaleTimeString() + "\n";
            box += "┃ argument " + (missing + 1) + " of " + elements.length + " is undefined\n";
            box += "┃ " + CLEAR + ansi.getFrameLink(parser.atindex(new Error(), depth)) + RED + "\n";
            box += "┗━━━━━━━━━━━━━━━━━━━━━ ... exit 107" + CLEAR;
            lastWords(box);
            if (ß.DEBUG) patiently(() => trace("Imposition Error", impose));
        } catch (failure) {
            reportFailure("ß.impose", failure);
        }
        process.exit(107);
    };
}
