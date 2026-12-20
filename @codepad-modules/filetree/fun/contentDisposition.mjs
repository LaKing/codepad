// @DOC Build an RFC 6266 `Content-Disposition: attachment` header value that is safe for any filename.
// Used by the /download route. A raw `filename="<name>"` breaks on names outside Latin-1 (ő, ű, CJK,
// emoji): node:http's header validation throws ERR_INVALID_CHAR, so the download fails with a 500.
// Latin-1 accents (á, í) pass validation but are sent as raw bytes that browsers decode
// inconsistently, so they need the same treatment.
//
// The value therefore carries:
//   - `filename="<ascii>"`  — an ASCII fallback: accents folded (árvíztűrő -> arvizturo), anything
//                             else non-printable-ASCII and the quoting-hostile `"` `\` `%` replaced
//                             with `_`. Old clients use this.
//   - `filename*=UTF-8''<pct>` — the exact name, RFC 5987/8187 encoded. Every current browser prefers
//                             this over `filename`. Emitted only when the fallback differs from the
//                             name, so plain ASCII names (spaces included) produce the same header
//                             as before.
//
// Control characters are stripped and the name is reduced to its basename first, so the result is
// always a valid header value and can never smuggle a path.
import path from "node:path";

const FALLBACK = "download";

// RFC 5987 attr-char excludes ' ( ) * which encodeURIComponent leaves alone.
function encodeRfc5987(value) {
    return encodeURIComponent(value).replace(/['()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
}

function asciiFallback(name) {
    const folded = name
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "") // combining marks left by NFKD: á -> a, ő -> o, ű -> u
        .replace(/[^\x20-\x7e]/g, "_") // anything still non-ASCII
        .replace(/["\\%]/g, "_"); // would break the quoted-string or be percent-decoded by some clients
    return folded.trim() ? folded : FALLBACK;
}

export function safeFilename(name) {
    let value = typeof name === "string" ? name : name == null ? "" : String(name);
    // toWellFormed: a lone surrogate would make encodeURIComponent throw.
    value = value.toWellFormed().replace(/[\x00-\x1f\x7f]/g, "");
    // POSIX basename only: "\" is a legal filename character on the server, and the fallback
    // already replaces it while filename* percent-encodes it.
    value = path.posix.basename(value);
    return value.trim() ? value : FALLBACK;
}

export default function contentDisposition(name) {
    const filename = safeFilename(name);
    const fallback = asciiFallback(filename);
    let header = `attachment; filename="${fallback}"`;
    if (fallback !== filename) header += `; filename*=UTF-8''${encodeRfc5987(filename)}`;
    return header;
}
