// @DOC The bounded projection behind every ß.sid(sid) logging context — a closed list of named
// fields with scalar-only, control-character-free, length-capped values
//
// WHY THIS EXISTS. `context()` in `../ß.sid.mjs` used to end in `...that`, and `that` is whatever
// the caller's receiver happens to be. On a plain method call — `ß.sid(sid).notice(text)` — the
// receiver IS the facade Proxy, whose own keys include the live socket.io `Socket`, the two
// `module`/`channel` setter arrows and the translator. `Object.keys(context)` is the log line's
// prefix (`@boilerplate/logging/include/makeLogger.mjs`), and the formatter renders every value it
// is given, so one such line printed the whole Socket graph: 4150 of 4718 lines of a dev boot came
// from ten of them. The defect was never the Socket — it was that the SHAPE was unbounded, so the
// next context to acquire a buffer, a request body or a credential field would publish it with no
// code change.
//
// TWO RULES, and both are closed:
//   • NAMES — only `LOG_CONTEXT_FIELDS` may be copied from a caller-supplied receiver. There is no
//     spread and no `Object.keys()`/`for…in` of any input anywhere in this file.
//   • VALUES — `boundValue` keeps scalars, coerces them to a string, replaces C0/C1 control
//     characters and caps the length. Objects, functions, symbols, null and undefined are OMITTED,
//     never `String()`-ed and never `toString()`-ed: a hostile or throwing `toString` must not be
//     reachable from a log call.
//
// The base fields are projected by the same rules as the caller's: `LOG_BASE_FIELDS` is the
// facade's own knowledge of the socket and is not overridable from a receiver — `user_id`,
// `user_name` and `sid` are deliberately ABSENT from `LOG_CONTEXT_FIELDS`, so no caller can relabel
// a line's user or forge its sid. Key order is base fields first, then list order.
//
// PROXY HAZARD. `that` is frequently the `ß.sid` Proxy, whose `get` trap logs a red
// "…can not be called." line for any key that is neither own, nor a connector, nor stored. Reading
// a listed key blindly would therefore emit one red line per missing key per log call. The
// `hasOwnProperty` test below runs through `[[GetOwnProperty]]`, which that Proxy does not trap, so
// only keys the target actually owns are ever READ. Do not replace it with `key in that` or with a
// bare `that[key] !== undefined`.
//
// Imported only by `../ß.sid.mjs`. The twin of this projection lives in
// `@fastify-modules/channelio/include/errorLogger.mjs` (a subset of these names, the same value
// rule); the two are pinned against each other by
// `@fastify-modules/channelio/selftest@servers/error-logger-facade-roundtrip.mjs`.

// Everything a caller may contribute to a ß.sid log context, by name. Extending this list is a
// contract change: a name that is not here is dropped silently (a per-call warning on the logging
// hot path would be the very noise this file removes).
export const LOG_CONTEXT_FIELDS = [
    "module",
    "channel",
    "identifier",
    "tree",
    "variable",
    "handler",
    "functionality",
    "build",
    "database",
    "collection",
    "document",
];

// The facade's own fields, in prefix order. Not overridable from a caller receiver.
export const LOG_BASE_FIELDS = ["module", "channel", "user_id", "user_name", "sid"];

// Mirrors channelio's `maxNameLength` (`@fastify-modules/channelio/store/socketBudgets.mjs`):
// four channelio log sites render a client-decoded name BEFORE `budget.nameValid` has run, so the
// cap the protocol would have enforced is the cap the log prefix enforces. A `tree` (protocol cap
// 2000) is therefore truncated in the prefix — accepted diagnostic loss; the packet's own refusal
// carries the full length.
export const LOG_VALUE_MAX = 200;

// C0 and C1 -> one space each. Covers \n and \r (a line break in a prefix forges a log line) and
// \x1b (an SGR sequence in a prefix forges a colour, and colour is how verify.sh decides a line is
// red). Written as a scan rather than a regex because `no-control-regex` rejects the character
// class, and a computed `new RegExp` would only hide the same thing from the linter.
function replaceControlCharacters(text) {
    let out = "";
    for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i);
        out += (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) ? " " : text[i];
    }
    return out;
}

// Scalars only. `undefined` means "omit this field" - never rendered, never stringified.
// The cap is applied BEFORE the scan: the replacement is 1:1 and length-preserving, so the result
// is identical either way, and a megabyte-long hostile string is then walked 200 characters rather
// than end to end on a path that runs for every log line.
export function boundValue(value) {
    const type = typeof value;
    if (type !== "string" && type !== "number" && type !== "boolean" && type !== "bigint") return undefined;
    const text = String(value);
    if (text.length > LOG_VALUE_MAX) return replaceControlCharacters(text.slice(0, LOG_VALUE_MAX - 1)) + "…";
    return replaceControlCharacters(text);
}

// Copy the listed names from `source` into `target`, bounded. `source` is read by own-property
// test only, so a Proxy get trap never fires for an absent key and an inherited property is not a
// contribution.
function copyBounded(source, target, fields) {
    if (source === null || typeof source !== "object") return target;
    for (const field of fields) {
        if (!Object.prototype.hasOwnProperty.call(source, field)) continue;
        const value = boundValue(source[field]);
        if (value !== undefined) target[field] = value;
    }
    return target;
}

// The one builder. `base` is the facade's own record of the socket, `that` the caller's receiver.
export function boundLogContext(base, that) {
    const context = copyBounded(base, {}, LOG_BASE_FIELDS);
    return copyBounded(that, context, LOG_CONTEXT_FIELDS);
}
