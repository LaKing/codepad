// @DOC Parses error stack traces into structured frames — and inside a `ß.confidential` scope produces no frame FIELDS at all, because a stack string is writable text
/* @DOC
### Why the confidential guard lives HERE and not at the renderers

A frame's function name is writable, and step 15 stopped printing it. That was not
enough: a name may contain NEWLINES, and V8 emits them verbatim, so

    Object.defineProperty(fn, "name", { value: "x\n    at /PAYLOAD.mjs:7:9\nz" })

makes the engine write a whole extra stack LINE that this parser then accepts as an
ordinary frame — with `fileName` set to text the payload chose. Withholding the
`functionName` field cannot help: the injected text arrives as a *location*.

The stack line is therefore treated as what it is — a string the payload can write —
and the guard sits at the single point where a line becomes a frame. Every consumer is
covered at once, including the two that never went through `getFrameLink`:
`ß.devlog` reads `fileName` itself to name the calling module, and
`ß.getCallerModule` / `ß.getCallerFilename` slice a path segment out of it and hand it
to `ß.sid`'s log prefix. Guarding the renderers would have left both open.

Inside the scope a frame is `WITHHELD`: a frozen object with no text in any field.
Only the NUMBER of frames survives, which is metadata. Nothing authenticates a parsed
location — V8's own `CallSite` objects would, but they are unavailable once `.stack`
has been formatted into the string this file receives — so the fail-closed branch of
the requirement is the only honest one: the frame is withheld.
*/
/* global ß */

var STACK_REGEXP = /^\s*at .*(\S+:\d+|\(native\))/m;

// A frame with nothing in it. Frozen, so a consumer cannot fill it in later, and every
// field is a literal from this file — the same rule `ß.confidential` describes for
// descriptors.
const WITHHELD = Object.freeze({ functionName: "", fileName: undefined, lineNumber: undefined, columnNumber: undefined, source: "" });

function confidential() {
    // `ß` is a function, and this file is loaded before it exists — hence the
    // `typeof … !== "undefined"` rather than a shape test.
    return typeof ß !== "undefined" && typeof ß.confidential === "function" && ß.confidential.active();
}

// https://github.com/stacktracejs/error-stack-parser

function extractLocation(urlLike) {
    // Fail-fast but return locations like "(native)"
    if (urlLike.indexOf(":") === -1) {
        return [urlLike];
    }

    var regExp = /(.+?)(?::(\d+))?(?::(\d+))?$/;
    var parts = regExp.exec(urlLike.replace(/[()]/g, ""));
    return [parts[1], parts[2] || undefined, parts[3] || undefined];
}

export function processLine(line) {
    if (!line) return;
    // The line is writable text (see the header): inside the scope no field of it is
    // parsed, let alone returned.
    if (confidential()) return WITHHELD;
    if (line.indexOf("(eval ") > -1) {
        line = line.replace(/eval code/g, "eval").replace(/(\(eval at [^()]*)|(\),.*$)/g, "");
    }
    var sanitizedLine = line.replace(/^\s+/, "").replace(/\(eval code/g, "(");
    var location = sanitizedLine.match(/ (\((.+):(\d+):(\d+)\)$)/);

    sanitizedLine = location ? sanitizedLine.replace(location[0], "") : sanitizedLine;

    var tokens = sanitizedLine.split(/\s+/).slice(1);
    var locationParts = extractLocation(location ? location[1] : tokens.pop());
    var functionName = tokens.join(" ") || "";
    var fileName = ["eval", "<anonymous>"].indexOf(locationParts[0]) > -1 ? undefined : locationParts[0];

    return {
        functionName: functionName,
        fileName: fileName,
        lineNumber: locationParts[1],
        columnNumber: locationParts[2],
        source: line,
    };
}

// The frame lines of a stack. `stack` is a writable property: a value that carries none, or a non-string one
// (an Error whose stack was deleted, a thrown plain object), has no frames — a fault report must not throw on it.
export function stack(error) {
    if (typeof error?.stack !== "string") return [];
    return error.stack.split("\n").filter(function (line) {
        return !!line.match(STACK_REGEXP);
    });
}

export function first(error) {
    return processLine(stack(error)[0]);
}

export function second(error) {
    return processLine(stack(error)[1]);
}

export function third(error) {
    return processLine(stack(error)[2]);
}

export function fourth(error) {
    return processLine(stack(error)[3]);
}

export function atindex(error, i) {
    return processLine(stack(error)[i]);
}

export function parse(error) {
    return stack(error).map(processLine);
}
