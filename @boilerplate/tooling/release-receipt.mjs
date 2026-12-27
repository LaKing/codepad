// @DOC Release receipt: the file inventory a release image carries, its byte-stable serialization, and the checks deployers run against it.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

// Receipts written before the Node port came from Python's json.dumps(indent=2, sort_keys=True); the receipt's
// SHA-256 is the release identity ("already deployed", rollback pairing), so serialization must stay byte-identical:
// keys in code-point order, two-space indent, and every non-ASCII UTF-16 unit escaped inside string tokens only.
export function codePointCompare(a, b) {
    if (!/[\uD800-\uDBFF]/.test(a) && !/[\uD800-\uDBFF]/.test(b)) return a < b ? -1 : a > b ? 1 : 0;
    const x = [...a];
    const y = [...b];
    for (let i = 0; i < Math.min(x.length, y.length); i++) {
        const difference = x[i].codePointAt(0) - y[i].codePointAt(0);
        if (difference !== 0) return difference;
    }
    return x.length - y.length;
}

// JSON.stringify already escapes quote, backslash and C0 controls exactly as Python does.
const quote = (text) => JSON.stringify(text).replace(/[\u007f-￿]/g, (unit) => "\\u" + unit.charCodeAt(0).toString(16).padStart(4, "0"));

function serialize(value, indent) {
    if (typeof value === "string") return quote(value);
    if (value === null || typeof value !== "object") return JSON.stringify(value);
    const inner = indent + "  ";
    if (Array.isArray(value)) return value.length === 0 ? "[]" : "[\n" + value.map((item) => inner + serialize(item, inner)).join(",\n") + "\n" + indent + "]";
    const keys = Object.keys(value).sort(codePointCompare);
    if (keys.length === 0) return "{}";
    return "{\n" + keys.map((key) => inner + quote(key) + ": " + serialize(value[key], inner)).join(",\n") + "\n" + indent + "}";
}

export function serializeReceipt(receipt) {
    return serialize(receipt, "") + "\n";
}

// Structural equality, as Python's == compares parsed JSON; a missing key equals only another missing key or null.
export const same = (a, b) => serialize(a ?? null, "") === serialize(b ?? null, "");

// Path segments as Python's PurePosixPath gives them: empty and "." segments drop out.
export const segments = (value) => String(value).split("/").filter((part) => part !== "" && part !== ".");

export function safePath(value) {
    const parts = segments(value);
    if (!value || String(value).startsWith("/") || parts.includes("..")) throw new Error("Unsafe release path: " + value);
    return parts;
}

// Synchronous reads consume the bytes before the next read. Share the buffer across the entire receipt.
const buffer = Buffer.alloc(1 << 20);

export function sha256File(file) {
    const hash = crypto.createHash("sha256");
    const descriptor = fs.openSync(file, "r");
    try {
        let read;
        while ((read = fs.readSync(descriptor, buffer, 0, buffer.length, null)) > 0) hash.update(buffer.subarray(0, read));
    } finally {
        fs.closeSync(descriptor);
    }
    return hash.digest("hex");
}

export function inventory(root) {
    const found = [];
    const walk = (relative) => {
        for (const name of fs.readdirSync(path.join(root, relative))) {
            const child = relative ? relative + "/" + name : name;
            const stat = fs.lstatSync(path.join(root, child));
            found.push([child, stat]);
            if (stat.isDirectory()) walk(child);
        }
    };
    walk("");
    const entries = [];
    for (const [name, stat] of found.sort(([a], [b]) => codePointCompare(a, b))) {
        if (stat.isSymbolicLink()) throw new Error("Release image contains a symlink: " + path.join(root, name));
        if (stat.isFile()) entries.push([name, { sha256: sha256File(path.join(root, name)), mode: stat.mode & 0o777 }]);
    }
    // fromEntries defines own properties: a file named "__proto__" is recorded, not taken as the prototype.
    return Object.fromEntries(entries);
}

// A path-keyed lookup that sees only the map's own entries, never Object.prototype ("constructor", "__proto__").
export const own = (map, key) => (Object.hasOwn(map, key) ? map[key] : undefined);

// A list field as Python read it: absent means empty; anything but a list of strings fails as Python's iteration did.
export function stringList(value, field) {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) throw new Error("Invalid " + field + ": not a list of strings");
    return value;
}

export function preservedPaths(receipt) {
    const paths = stringList(receipt.preservedCollectionPaths, "preservedCollectionPaths");
    for (const value of paths) {
        const parts = safePath(value);
        if (parts.length < 2 || !receipt.collections.includes(parts[0])) throw new Error("Preserved artifact must be inside a collection: " + value);
        if (Object.keys(receipt.files).some((name) => name === value || name.startsWith(value + "/"))) throw new Error("Preserved artifact overlaps committed code: " + value);
    }
    return new Set(paths);
}

export const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

export function readReceipt(candidate, receiptName = "receipt.json") {
    const receipt = readJson(path.join(candidate, receiptName));
    const files = receipt.files;
    if (receipt.schema !== 1 || !files || (typeof files === "object" && Object.keys(files).length === 0)) throw new Error("Invalid release receipt");
    for (const name of Object.keys(files)) safePath(name);
    preservedPaths(receipt);
    return receipt;
}

export function verify(candidate) {
    const receipt = readReceipt(candidate);
    if (!same(inventory(path.join(candidate, "image")), receipt.files)) throw new Error("Release image differs from its receipt");
    return receipt;
}

const isLink = (file) => {
    try {
        return fs.lstatSync(file).isSymbolicLink();
    } catch {
        return false;
    }
};

// project is already resolved, so nothing above it can be a link.
export function verifyDeployed(candidate, project, receiptName) {
    const receipt = readReceipt(candidate, receiptName);
    for (const [name, expected] of Object.entries(receipt.files)) {
        const file = path.join(project, ...safePath(name));
        for (let ancestor = file; ; ancestor = path.dirname(ancestor)) {
            if (isLink(ancestor)) throw new Error("Symlink in deployed code path: " + name);
            if (ancestor === project || ancestor === path.dirname(ancestor)) break;
        }
        const stat = fs.statSync(file, { throwIfNoEntry: false });
        if (!stat?.isFile() || sha256File(file) !== expected.sha256) throw new Error("Deployed content mismatch: " + name);
        if ((stat.mode & 0o777) !== expected.mode) throw new Error("Deployed mode mismatch: " + name);
    }
    const expectedPaths = new Set(Object.keys(receipt.files));
    const preserved = preservedPaths(receipt);
    const relative = (file) => path.relative(project, file);
    // Mirrors os.walk without following links: a link to a directory counts as a directory (so a linked
    // node_modules is pruned like a real one), every other entry as a file; any remaining link is refused.
    const walk = (directory) => {
        const dirs = [];
        const files = [];
        for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => codePointCompare(a.name, b.name))) {
            const full = path.join(directory, entry.name);
            const isDirectory = entry.isDirectory() || (entry.isSymbolicLink() && fs.statSync(full, { throwIfNoEntry: false })?.isDirectory() === true);
            (isDirectory ? dirs : files).push(full);
        }
        const keptDirs = dirs.filter((full) => path.basename(full) !== "node_modules" && !preserved.has(relative(full)));
        const keptFiles = files.filter((full) => !preserved.has(relative(full)));
        for (const full of [...keptDirs, ...keptFiles]) if (isLink(full)) throw new Error("Unexpected deployed symlink: " + full);
        for (const full of keptFiles) if (!expectedPaths.has(relative(full))) throw new Error("Unexpected deployed file: " + relative(full));
        keptDirs.forEach(walk);
    };
    for (const name of receipt.collections) if (fs.statSync(path.join(project, name), { throwIfNoEntry: false })?.isDirectory()) walk(path.join(project, name));
    return expectedPaths.size;
}

// The module dnf.sh scripts (<collection>/<module>/dnf.sh, the install.sh glob) a release must run: new or changed
// since the previous receipt. Without a previous receipt nothing is known to be installed, so every one runs (each
// is idempotent). A removed module's script is not in the candidate and never runs.
// Two installers read the version they install from another file, so a change of that file runs them as well. For Node,
// deploy-release.sh resolves the pinned executable right afterwards, with the service already stopped.
const DECISION_FILES = {
    "@installation-modules/nodejs/dnf.sh": "@boilerplate/node-version",
    "@installation-modules/mongodb/dnf.sh": "@installation-modules/mongodb/version-policy.sh",
};
export function systemPackageScripts(receipt, previous) {
    const before = previous ? previous.files : {};
    const changed = (name) => own(before, name)?.sha256 !== own(receipt.files, name)?.sha256;
    return Object.keys(receipt.files)
        .sort(codePointCompare)
        .filter((name) => segments(name).length === 3 && segments(name)[2] === "dnf.sh" && (changed(name) || (own(DECISION_FILES, name) !== undefined && changed(DECISION_FILES[name]))));
}

// Files whose change needs more than a code sync: dependency installs (npm.sh and its manifests), system packages
// (dnf.sh), the Node pin and the MongoDB version decision. quick-deploy.sh syncs code and restarts; the full release installs, so it refuses these.
const QUICK_BLOCKING_NAMES = new Set(["package.json", "package-lock.json", "npm.sh", "dnf.sh", "node-version", "version-policy.sh", "deployment-scope.json"]);

// Why this candidate cannot go out as a quick (code-only) deploy over the deployed receipt; empty means it can.
// Without a deployed receipt nothing is known to be installed, and a changed root set changes what the host owns.
export function quickDeployBlockers(receipt, previous) {
    if (!previous) return ["no deployed receipt to compare with"];
    const reasons = ["collections", "rootFiles", "preservedCollectionPaths"].filter((key) => !same(receipt[key], previous[key])).map((key) => key + " differ");
    const before = previous.files;
    const after = receipt.files;
    for (const name of [...new Set([...Object.keys(before), ...Object.keys(after)])].sort(codePointCompare)) {
        if (QUICK_BLOCKING_NAMES.has(segments(name).at(-1)) && own(before, name)?.sha256 !== own(after, name)?.sha256) reasons.push("changed: " + name);
    }
    return reasons;
}

export function readPreviousReceipt(file) {
    if (!fs.existsSync(file)) return null;
    const previous = readJson(file);
    const files = previous?.files;
    if (files === null || typeof files !== "object" || Array.isArray(files)) throw new Error("Invalid previous receipt: " + file);
    return previous;
}
