// @DOC Regression test for the /download Content-Disposition header. The route used to interpolate the
// raw name into `filename="..."`, and node:http rejected 'Teszt dokumentum árvíztűrő.pdf' (ő and ű are
// outside Latin-1) with ERR_INVALID_CHAR, so the download failed. This asserts every produced value
// passes node:http's own header validation, that Unicode names carry an RFC 5987 filename* that
// decodes back to the exact name plus an ASCII fallback, and that plain ASCII names (spaces included)
// keep the simple form. Pure function, no filesystem, safe on a live thread.
import { validateHeaderValue } from "node:http";
import contentDisposition from "../fun/contentDisposition.mjs";

function assert(condition, message) {
    if (!condition) throw new Error("content-disposition: " + message);
}

function parse(header) {
    const fallback = /filename="([^"]*)"/.exec(header)?.[1];
    const star = /filename\*=UTF-8''([^;\s]+)/.exec(header)?.[1];
    return { fallback, exact: star === undefined ? undefined : decodeURIComponent(star) };
}

function valid(header) {
    try {
        validateHeaderValue("Content-Disposition", header);
        return /^[\x20-\x7e]*$/.test(header);
    } catch {
        return false;
    }
}

export default async function () {
    // --- THE BUG: non-Latin-1 name --------------------------------------------------------------
    const name = "Teszt dokumentum árvíztűrő.pdf";
    let raw = true;
    try { validateHeaderValue("Content-Disposition", `attachment; filename="${name}"`); } catch { raw = false; }
    assert(raw === false, "oldHeaderWasRejected");

    const header = contentDisposition(name);
    assert(valid(header), "unicodeHeaderIsValidAscii");
    const unicode = parse(header);
    assert(unicode.exact === name, "unicodeRoundTripsThroughFilenameStar");
    assert(unicode.fallback === "Teszt dokumentum arvizturo.pdf", "unicodeHasFoldedAsciiFallback");

    // --- ASCII with spaces keeps the simple form -------------------------------------------------
    const ascii = contentDisposition("My report final.pdf");
    assert(ascii === 'attachment; filename="My report final.pdf"', "asciiWithSpacesUnchanged");

    // --- Latin-1-only accents are also encoded (raw bytes decode inconsistently) -----------------
    const latin = parse(contentDisposition("Ádám.txt"));
    assert(latin.exact === "Ádám.txt" && latin.fallback === "Adam.txt", "latin1Encoded");

    // --- hostile / odd input stays a valid header ------------------------------------------------
    const cases = ['a"b\\c%d.txt', "line\r\nX-Injected: 1.txt", "../../etc/passwd", "日本語.zip", "emoji 😀.png", "\ud800lone.txt", "", null, "ő"];
    for (const c of cases) assert(valid(contentDisposition(c)), "validFor " + JSON.stringify(c));
    const quoted = parse(contentDisposition('a"b\\c%d.txt'));
    assert(quoted.fallback === "a_b_c_d.txt" && quoted.exact === 'a"b\\c%d.txt', "quotingCharsEscaped");
    assert(parse(contentDisposition("line\r\nX-Injected: 1.txt")).fallback === "lineX-Injected: 1.txt", "controlCharsStripped");
    assert(parse(contentDisposition("../../etc/passwd")).fallback === "passwd", "pathReducedToBasename");
    assert(parse(contentDisposition("日本語.zip")).exact === "日本語.zip", "cjkRoundTrips");
    assert(parse(contentDisposition("")).fallback === "download", "emptyGetsDefault");
    assert(/filename\*=UTF-8''[^'()*]*$/.test(contentDisposition("it's (1)*ő.txt")), "rfc5987ReservedCharsEncoded");
}
