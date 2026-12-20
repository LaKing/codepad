// @DOC ANSI escape codes and terminal hyperlink utilities

import * as path from "path";

const $BLUE = "\x1b[34m";
const $CLEAR = "\x1b[0m";

const OSC = "\u001B]";
const BEL = "\u0007";
const SEP = ";";
const ANSITAG = OSC + "8" + SEP + SEP;

export function getLinkHref(url, text) {
    if (!url) return;
    if (!text) text = url;
    return $BLUE + ANSITAG + url + BEL + text + ANSITAG + BEL + $CLEAR;
}

export function getFileHref(file, line = 1) {
    if (!file) return "";
  	const pathbase = ß.CWD || process.cwd();

    file = file.replace("file://", "");
    // if file is in the CWD filter it out from the link. This assumes that relative links in our IDE resolve
    let relative_file = file.substring(0, pathbase.length) === pathbase ? file.substring(pathbase.length) : file;
    // even relative links must start with '/' ...
    if (!relative_file.startsWith(path.sep)) return file + ":" + line;
    return getLinkHref((ß.EDITOR_LINKBASE || '') + file + "?line=" + line, relative_file + ":" + line);
}

// Confidential scope (ß.confidential): a frame is built from a stack STRING, and a
// writable function name can put payload text into any field of it — the name itself,
// and (via a newline in that name) an entire synthetic line whose apparent FILE and
// LINE the payload chose. Nothing here can tell that frame from a real one, so inside
// the scope this renders no field of it at all.
//
// The parser withholds the fields as well (`error-stack-parser.mjs`), which is
// what covers the consumers that never call this function. This guard stays because
// this is the renderer, and it must not depend on its input having come from there.
export function getFrameLink(o) {
    if (typeof ß !== "undefined" && typeof ß.confidential === "function" && ß.confidential.active()) return "<frame>";
    if (typeof o === "object") if (o.fileName && o.lineNumber && o.columnNumber) return o.functionName + " @ " + getFileHref(o.fileName, o.lineNumber) + ":" + o.columnNumber;

    return o;
}
