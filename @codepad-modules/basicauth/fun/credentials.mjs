// @DOC Pure credential helpers: sha512Hex (default), isSha512Hex, digestsEqual, parseBasicAuthorization, validUsername, safeLogName
// The credential scheme is a single unsalted SHA-512 over the UTF-8 password bytes, lowercase hex — the
// format already stored under the users root and verified by the sibling consumers (workflows dashboard,
// ALBERT). Comparison is constant-time on equal-length buffers. Everything here is synchronous and pure.
import { createHash, timingSafeEqual } from "node:crypto";

const SHA512_HEX = /^[0-9a-f]{128}$/i;
// Userdir usernames become directory names: one path component, no separators, no leading dot, at most 64 chars.
const USERNAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const LOG_NAME_MAX = 64;

export default function sha512Hex(password) {
    return createHash("sha512").update(String(password), "utf8").digest("hex");
}

export function isSha512Hex(value) {
    return typeof value === "string" && SHA512_HEX.test(value);
}

// Constant-time comparison of two SHA-512 hex digests; anything that is not a digest compares unequal.
export function digestsEqual(a, b) {
    if (!isSha512Hex(a) || !isSha512Hex(b)) return false;
    return timingSafeEqual(Buffer.from(a.toLowerCase(), "hex"), Buffer.from(b.toLowerCase(), "hex"));
}

// `Authorization: Basic <base64(user:password)>` → { username, password } or null when malformed.
// Splits on the FIRST colon only: RFC 7617 forbids a colon in the user-id but allows any in the password,
// and the previous `split(":")` silently truncated such passwords.
export function parseBasicAuthorization(header) {
    if (typeof header !== "string") return null;
    const match = /^basic\s+([A-Za-z0-9+/]+=*)\s*$/i.exec(header);
    if (!match) return null;
    const decoded = Buffer.from(match[1], "base64").toString("utf8");
    const colon = decoded.indexOf(":");
    if (colon < 0) return null;
    return { username: decoded.slice(0, colon), password: decoded.slice(colon + 1) };
}

export function validUsername(name) {
    return typeof name === "string" && USERNAME.test(name);
}

// A username is attacker-controlled input on a failed attempt: bound its length and strip control
// characters and whitespace before it reaches a log line or a JSON record (no log injection, no newlines).
export function safeLogName(name) {
    if (name === null || name === undefined) return null;
    let safe = String(name).replace(/[\p{Cc}\s]/gu, "?");
    if (safe.length > LOG_NAME_MAX) safe = safe.slice(0, LOG_NAME_MAX);
    return safe;
}
