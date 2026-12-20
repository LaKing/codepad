// @DOC Global Ł debug logger with file location and formatting
/* @DOC
### Superglobal Logging `Ł` function is to be used during development
Place a temporary `console.log()`-like function with a single special character, that can be tracked down with ease within the project.
`Ł()` is an enhanced `console.log` that prints it's arguments in seperate lines, and indicates when and where it has been called from.
It is very useful in development, to analyze objects and variables in the code. Production-ready code should not contain this logging helper.
*/

const $CLEAR = "\x1b[0m";

import * as ansi from "./include/ansi.mjs";
import * as parser from "./include/error-stack-parser.mjs";
import * as logify from "./include/logify.mjs";
import { format } from "node:util";
import { out } from "./include/print.mjs";
const index = 3 + process.cwd().split("/").length;

const eol = "\n";
function DEV_Ł(...args) {
    // Confidential scope (ß.confidential). `Ł` exists to answer "where did this run
    // and with what" — inside the scope it keeps the WHERE (the source links below
    // are the point of it) and replaces the WHAT with descriptors. The live path is
    // whatever an author's own `Ł` reaches while a feature is in flight (the provider
    // adapters' default handlers are silent no-ops). The redaction is unconditional:
    // this function cannot know what its caller holds.
    if (typeof ß.confidential === "function" && ß.confidential.active()) args = ß.confidential.redact(args);

    let firsttype = typeof args[0];
    if (firsttype === "object") {
        if (Array.isArray(args[0])) firsttype = "array with " + args[0].length + " elements";
        else firsttype = "object";
    }

    const ex = new Error();
    const sx = parser.second(ex);
    const tx = parser.third(ex);
    // `sx.fileName` is read straight into the header here, so this line is a frame
    // renderer too — and a withheld frame (confidential scope) has no fileName.
    const module = sx && sx.fileName ? sx.fileName.split("/")[index] : "no-module";
    // Selftest attribution (ß.selftestRoute): tagged in place. `Ł` is an
    // AUTHORING tool — it exists to be watched on the console while someone is
    // writing code — so diverting it into a file would defeat its purpose. The
    // tag says which test produced it; shipped code carries no `Ł` at all.
    const route = ß.selftestRoute();
    const mark = route === false ? "" : "test:" + route.key + " ";
    let log =
        "┏━━━ " +
        (this || "") +
        "Ł " +
        mark +
        ß.THREAD_LOGGING_PREFIX +
        " " +
        ß.THREAD +
        " " +
        module +
        " " +
        new Date().toLocaleTimeString().split(" ")[0] +
        " #0 " +
        firsttype +
        $CLEAR +
        eol;
    // print each argument as good as possible
    log += logify.argumenter(args);
    // and the final source
    log += "┗━━━ " + (this || "") + "Ł " + ansi.getFrameLink(sx) + " via " + ansi.getFrameLink(tx) + $CLEAR;

    out(log);

    return args[0];
}

function PROD_Ł(...args) {
    const ex = new Error();

    if (typeof ß.confidential === "function" && ß.confidential.active()) args = ß.confidential.redact(args);
    const route = ß.selftestRoute();
    out(format(ß.THREAD_LOGGING_PREFIX + (route === false ? "" : " test:" + route.key) + " ŁOG |", ...args, "|", ansi.getFrameLink(parser.second(ex))));
    return args[0];
}

let exported;

if (process.env.NODE_ENV === "production") exported = PROD_Ł;
else exported = DEV_Ł;

const global = (0, eval)("this");
global["Ł"] = exported;

const BG_BLACK = "\x1b[40m";
global["Ł0"] = DEV_Ł.bind(BG_BLACK);

const BG_BRIGHT_BLUE = "\x1b[104m";
global["Ł1"] = DEV_Ł.bind(BG_BRIGHT_BLUE);

const BG_RED = "\x1b[41m";
global["Ł2"] = DEV_Ł.bind(BG_RED);

const BG_GREEN = "\x1b[42m";
global["Ł3"] = DEV_Ł.bind(BG_GREEN);

const BG_YELLOW = "\x1b[43m";
global["Ł4"] = DEV_Ł.bind(BG_YELLOW);

const BG_BLUE = "\x1b[44m";
global["Ł5"] = DEV_Ł.bind(BG_BLUE);

const BG_MAGENTA = "\x1b[45m";
global["Ł6"] = DEV_Ł.bind(BG_MAGENTA);

const BG_CYAN = "\x1b[46m";
global["Ł7"] = DEV_Ł.bind(BG_CYAN);

const BG_BRIGHT_RED = "\x1b[101m";
global["Ł8"] = DEV_Ł.bind(BG_BRIGHT_RED);

const BG_BRIGHT_BLACK = "\x1b[100m";
global["Ł9"] = DEV_Ł.bind(BG_BRIGHT_BLACK);

export default exported;
