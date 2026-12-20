// @DOC Selftest write assertion — ß.selftest.expectWrite(result, what, details) throws with the returned error value and the identifiers when a database write did not return true

// Database writes return their failure as a VALUE (@database-modules/documentation.md, "Error-as-value contract"):
// true on success, a translated string, an Error or a typed object ({ reason, message, … }) otherwise. A test
// that writes `if ((await Doc.save()) !== true) throw new Error("fixture save failed")` throws that value away,
// and the report says only that something failed; the cause then costs a diagnostic drive. This keeps it.

const MAX = 600;

function clip(text) {
    return text.length > MAX ? text.slice(0, MAX) + "…" : text;
}

// The returned value as one line. Never throws: a value whose message, toString or JSON form throws still
// yields a description, so the assertion reports the write rather than its own formatting failure.
export function describeWriteResult(value) {
    try {
        if (value === undefined || value === null || typeof value === "boolean" || typeof value === "number") return "returned " + String(value);
        if (typeof value === "string") return value;
        if (value instanceof Error) return (value.reason ? value.reason + ": " : "") + (value.message || String(value));
        const head = [value.reason, value.message].filter((v) => typeof v === "string" && v !== "").join(": ");
        const json = JSON.stringify(value);
        return head ? head + " " + json : json;
    } catch {
        return "returned an unprintable " + typeof value;
    }
}

// A class instance (a BSON id, a Date) prints through its own toString; plain values and objects as JSON.
function detailValue(v) {
    if (typeof v === "string") return v;
    if (v !== null && typeof v === "object" && !Array.isArray(v) && Object.getPrototypeOf(v) !== Object.prototype) return String(v);
    return JSON.stringify(v) ?? String(v);
}

function describeDetails(details) {
    if (details === undefined || details === null) return "";
    try {
        const entries = Object.entries(details).map(([k, v]) => k + "=" + detailValue(v));
        return entries.length ? " [" + entries.join(", ") + "]" : "";
    } catch {
        return " [details unprintable]";
    }
}

// `result` is what the write returned, `what` names the write ("transport fixture save"), `details` the
// identifiers that make the failure findable (ids, names, the field under test); a BSON id prints as its
// string. Returns true; any other result throws `<what> failed: <cause> [<details>]` with the value as `cause`.
export function expectWrite(result, what, details) {
    if (result === true) return true;
    const label = typeof what === "string" && what.trim() ? what.trim() : "database write";
    throw new Error(clip(label + " failed: " + describeWriteResult(result)) + describeDetails(details), { cause: result });
}
