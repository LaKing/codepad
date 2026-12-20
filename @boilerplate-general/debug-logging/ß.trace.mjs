// @DOC Logs full stack trace with clickable file links
import * as ansi from "./include/ansi.mjs";
import * as parser from "./include/error-stack-parser.mjs";
import * as logify from "./include/logify.mjs";
import { err as printError } from "./include/print.mjs";

const eol = "\n";

export default function trace(...args) {
    // Confidential scope (ß.confidential): the stack here is already locally
    // constructed (frames only), but the arguments are the caller's.
    if (typeof ß.confidential === "function" && ß.confidential.active()) args = ß.confidential.redact(args);

    const error = new Error();
    const stack = parser.stack(error);
    stack.shift();

    let str = "";
    // Selftest attribution (ß.selftestRoute): the box header carries the running
    // test's key. Tagged, never diverted — this writes to stderr, the stream
    // `verify.sh` scans for failures, and a trace that a test provoked must stay
    // as visible as any other.
    const route = ß.selftestRoute();
    const mark = route === false ? "" : "test:" + route.key + " ";

    str += "┏━━━ trace " + mark + ß.THREAD_LOGGING_PREFIX + " " + ß.THREAD + " " + new Date().toLocaleTimeString() + eol;
    str += logify.argumenter(args);
    stack.forEach((e) => (str += "┃ " + ansi.getFrameLink(parser.processLine(e)) + eol));
    str += "┗━━━━ " + ansi.getFrameLink(parser.second(new Error()));
    printError(str);
}
