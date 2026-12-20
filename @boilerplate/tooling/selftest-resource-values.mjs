// @DOC How a value or a name of the instance enters a resource snapshot: as a digest that keeps the order of a definition, or as a name that shows no person and no secret.
import { createHash } from "node:crypto";

// Keys whose raw values must never appear in persisted diagnostics; hashed or marked volatile.
const SENSITIVE_KEY = /(secret|token|password|passwd|apikey|api_key|auth|cookie|credential|private|email|phone|ssn|personal|pii)/i;

export const digest = (text) => "sha256:" + createHash("sha256").update(text).digest("hex").slice(0, 16);

// The exact text of a value: two different values never have the same text. null: the value has, or holds, a type without
// one, for example a function, a class instance or an invalid date. The order of the keys stays: in a compound index, a sort
// or a list of options it is a part of the meaning, and serializeReceipt() sorts it.
export function exactText(value, parents = []) {
    if (value === null || value === undefined || typeof value === "boolean") return String(value);
    if (typeof value === "string") return JSON.stringify(value); // escapes a lone surrogate, which UTF-8 replaces
    if (typeof value === "number") return Object.is(value, -0) ? "-0" : String(value);
    if (typeof value === "bigint") return value + "n";
    if (typeof value !== "object" || parents.includes(value)) return null;
    const list = (items, open, close) => (items.includes(null) ? null : open + items.join(",") + close);
    const inner = (item) => exactText(item, [...parents, value]);
    const type = Object.getPrototypeOf(value);
    if (type === Date.prototype) return Number.isNaN(value.getTime()) ? null : "Date(" + value.getTime() + ")";
    if (type === RegExp.prototype) return "RegExp(" + JSON.stringify(String(value)) + ")";
    if (type === Map.prototype || type === Set.prototype) return list([inner([...value])], type.constructor.name + "(", ")");
    if (type === Array.prototype) return Object.keys(value).length === value.length ? list(Array.from(value, inner), "[", "]") : null;
    if ((type !== Object.prototype && type !== null) || Object.getOwnPropertySymbols(value).length > 0) return null;
    return list(
        Object.entries(value).map(([key, item]) => {
            const text = inner(item);
            return text === null ? null : JSON.stringify(key) + ":" + text;
        }),
        "{",
        "}",
    );
}

// The version fields of a resource that holds this value.
export function versionOf(value) {
    const text = exactText(value);
    if (text === null) return { fingerprint: null, volatile: true, volatileReason: "the value has a type without an exact text" };
    return { fingerprint: digest(text), volatile: false };
}

// The version fields of a query. An identifier is a text, a safe integer, a bigint or a valid date.
export function queryVersion(id) {
    if (id === undefined || id === null) return { fingerprint: null, volatile: true, volatileReason: "query membership without a version identifier" };
    const text = (typeof id === "string" && id !== "") || Number.isSafeInteger(id) || typeof id === "bigint" || id instanceof Date ? exactText(id) : null;
    if (text === null) return { fingerprint: null, volatile: true, volatileReason: "the version identifier of the query has no exact text" };
    return { fingerprint: digest(text), volatile: false, volatileReason: null };
}

export function isSensitiveName(name) {
    return SENSITIVE_KEY.test(String(name ?? ""));
}

// A caller's free name in a key or a diagnostic: a name with white space or an email address is hashed.
export const safeName = (name) => (/\s|[^\s@/]+@[^\s@/]+\.\w/.test(String(name)) ? digest(String(name)) : String(name));
