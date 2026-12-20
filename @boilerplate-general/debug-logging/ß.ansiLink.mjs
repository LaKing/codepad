// @DOC `ß.ansiLink(url, text)` prints a clickable terminal hyperlink to this host (the plain URL in production); ß.ansiLinkHref returns one instead
import { out } from "./include/print.mjs";

const $GRAY = "\x1b[37m";
const $CLEAR = "\x1b[0m";

const OSC = "\u001B]";
const BEL = "\u0007";
const SEP = ";";
const ANSITAG = OSC + "8" + SEP + SEP;

const linkbase = "https://" + ß.HOSTNAME;

export default function ansiLink(url, text) {
    if (!url) return;
    if (!text) text = url;
    // Confidential scope (ß.confidential): a global that prints to the log is a
    // sink, and both arguments are the caller's text. See
    // `@boilerplate-general/ambient-context/ß.confidential.mjs` for the closed set.
    if (typeof ß.confidential === "function" && ß.confidential.active()) [url, text] = ß.confidential.redact([url, text]);
    if (ß.PROD) return out(url);
    out($GRAY + ANSITAG + linkbase + url + BEL + text + ANSITAG + BEL + $CLEAR);
}
