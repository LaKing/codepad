// @DOC Declares config/users.json, the JSON credential source: { "users": { "<name>": { "sha512": "<128 hex>" } | { "password": "<plaintext>" } } }
// Loaded by the config loader into this.config.users / ß.config.basicauth.users: the file lives in ß.CFG
// (directory 0700, file 0600, both enforced by the loader), a missing file is created from the skeleton
// below, and it is read at boot by each servers thread — a change takes effect after they restart (`bash verify.sh`). Not `secret: true`:
// secrets/ is in no .gitignore the commit filter reads, whereas /config/ is excluded from commits and
// never overwritten by deploy.sh. Each entry carries exactly one of `sha512` (recommended; produce it with
// `printf '%s' "$password" | sha512sum`) or `password` (plaintext, kept for continuity with the retired
// users.json and discouraged). Validation failure leaves the source unavailable and the loader logs it red.
const SHA512_HEX = /^[0-9a-f]{128}$/i;

function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function validEntry(entry) {
    if (!isPlainObject(entry)) return false;
    const hasDigest = Object.prototype.hasOwnProperty.call(entry, "sha512");
    const hasPassword = Object.prototype.hasOwnProperty.call(entry, "password");
    if (hasDigest === hasPassword) return false;
    if (hasDigest) return typeof entry.sha512 === "string" && SHA512_HEX.test(entry.sha512);
    return typeof entry.password === "string" && entry.password.length > 0;
}

// Must return exactly `true` for an accepted value (config loader contract). `{}` counts as "no users".
export function validate(value) {
    if (!isPlainObject(value)) return false;
    if (!Object.prototype.hasOwnProperty.call(value, "users")) return true;
    if (!isPlainObject(value.users)) return false;
    for (const [name, entry] of Object.entries(value.users)) {
        if (typeof name !== "string" || name === "") return false;
        if (!validEntry(entry)) return false;
    }
    return true;
}

export default function () {
    return {
        file: "users.json",
        defaults: { users: {} },
        validate,
    };
}
