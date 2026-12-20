// @DOC The boxed fault report of đ, Đ and the unhandled-rejection trap — header, headline, context arguments, the error's frames, the reporting call site — and the two rules every fault sink keeps: a value is described without throwing, and a report that fails is said in one line instead of becoming a second fault.
import * as ansi from "./ansi.mjs";
import * as parser from "./error-stack-parser.mjs";
import * as logify from "./logify.mjs";
import { err, lastWords } from "./print.mjs";

// The rule under the headline follows the headline's length, up to this many characters.
const RULE_MAX = 120;

// String() throws for a null-prototype object and for a toString that throws; a fault report must not.
export function describe(value) {
    try {
        return String(value);
    } catch {
        return Object.prototype.toString.call(value);
    }
}

// title: what follows "┏━━━ " in the header. verify.sh fails a boot on "^┏━━━ (đeterminate|ĐETONATE) "
// (BOX_PATTERN), so the header starts the text and those two titles keep their first word.
// error: the Error whose frames are listed. site: the frame named in the footer, after `glyph`.
export function faultBox({ title, headline, args = [], error, glyph, site }) {
    let box = "┏━━━ " + title + "\n";
    box += "┃ " + headline + "\n";
    box += logify.argumenter(args);
    box += "┠┅┅" + "┅".repeat(Math.min(Math.max(headline.length - 1, 0), RULE_MAX)) + "\n";
    for (const line of parser.stack(error)) box += "┃ " + ansi.getFrameLink(parser.processLine(line)) + "\n";
    return box + "┗━━━━ " + glyph + " " + ansi.getFrameLink(site);
}

// What may be said of the failure of a report. Inside a confidential scope (ß.confidential) its message and its
// stack are as input-controlled as the fault's own (a Proxy's trap can throw the payload), so only the descriptor
// is printed; when the scope cannot even be asked, nothing is.
function failureText(failure) {
    try {
        if (typeof ß.confidential === "function" && ß.confidential.active()) return ß.confidential.errorText(failure);
    } catch {
        return "<withheld>";
    }
    return describe(failure?.stack || failure);
}

// A sink that could not build or write its report (a renderer or ß itself failed): one red line, which verify.sh
// reads as a fault. exits: the sink ends the process right after (Đ, a fatal rejection, an imposition), so the
// line is written the patient way; đ goes on living and passes false. Never throws.
export function reportFailure(sink, failure, exits = true) {
    try {
        (exits ? lastWords : err)("\x1b[31m" + sink + " could not report a fault: " + failureText(failure) + "\x1b[0m");
    } catch {
        // the log itself is unavailable
    }
}
