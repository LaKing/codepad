// @DOC Path rules of the selftest snapshot and diff: which paths count as source, who owns them and which are documentation.
import { createHash } from "node:crypto";
import { safePath } from "./release-receipt.mjs";

const COLLECTION = /-(general|loaders|modules)$/;
// project.log is a link into runtime/ and changes with every log line.
export const IGNORED_TOP = new Set(["runtime", "datastore", "secrets", "node_modules", "fox-release", "project.log"]);
export const IGNORED_ANY = new Set(["node_modules", ".git", ".cache", "dist", "__pycache__"]);
// The module manager takes every directory of a collection as a module, whatever its name, and the runner every .mjs file
// of a selftest directory. So no name is ignored at the module position, and a dot name nowhere in a collection.
// One rule for both sides: a path that only one side holds reads as a change.
export function isIgnored(segs) {
    const collection = COLLECTION.test(segs[0]);
    if (IGNORED_TOP.has(segs[0]) || segs.some((seg, i) => IGNORED_ANY.has(seg) && !(collection && i === 1))) return true;
    return !collection && segs.some((seg) => seg.startsWith("."));
}
// A dot file that is no code (.gitignore, an editor's lock). A release receipt lists some that a candidate does not have.
export const isDotFile = (segs) => segs.at(-1).startsWith(".") && !segs.at(-1).endsWith(".mjs");

// The checksums of module-content.mjs leave out what the root .gitignore names. So it is an input of the module rule, and a
// snapshot without it would not see that input change.
export const isRuleFile = (segs) => segs.length === 1 && segs[0] === ".gitignore";

// Root files that no module owns and whose effect is known: the number that each checkpoint steps, and the file above,
// whose effect is in the module checksums. A change of them is named and does not make the scope unknown.
export const VERSION_FILES = new Set(["version", "@boilerplate/version"]);
export const isBoundedRoot = (rel) => VERSION_FILES.has(rel) || isRuleFile([rel]);

const DOC_ONLY = /\.(md|txt)$/i;
const DOC_PATH = /^(changelog\/|@boilerplate\/documentation\/)/;
export const isDocOnly = (logicalPath) => DOC_ONLY.test(logicalPath) || DOC_PATH.test(logicalPath);
// Documentation as the owner's table means it. Another *.txt file can be the list of a gate, so it is not in here.
export const isDocumentation = (logicalPath) => /\.md$/i.test(logicalPath) || DOC_PATH.test(logicalPath);

// The path of a file as snapshots, plans and explanations show it. A file in <module>/documents/ can have the name of a
// record, for example of a person, so a digest replaces that name: stable, different for each file, and without effect on a
// path that already has it. The names that are part of the convention stay: the target directory and, in a
// `collections` directory, the collection that a seed defines (@boilerplate-loaders/documents/module.md).
const PLAIN = /^[\w.-]+$/;
export function publicPath(rel) {
    const segs = String(rel).split("/");
    if (!COLLECTION.test(segs[0]) || segs[2] !== "documents" || segs.length < 4) return rel;
    const isSeed = segs.length > 4 && /^([^.]*\.)?collections$/.test(segs[3]);
    const seedName = /^[\w-]+(\.(json|mjs))?$/;
    const kept = segs.length === 4 || !PLAIN.test(segs[3]) ? 3 : isSeed && seedName.test(segs[4]) ? 5 : 4;
    const rest = segs.slice(kept).join("/");
    if (rest === "" || /^doc-[0-9a-f]{16}(\.\w+)?$/.test(rest)) return rel;
    const extension = /\.(json|mjs|js|md|txt)$/.exec(rest)?.[0] ?? "";
    return [...segs.slice(0, kept), "doc-" + createHash("sha256").update(rel).digest("hex").slice(0, 16) + extension].join("/");
}

// Classifies a logical path into its owning collection/module or root-level category.
export function ownerOf(logicalPath) {
    const segs = safePath(logicalPath);
    if (segs[0] === "@boilerplate") return { kind: "framework-core", collection: "@boilerplate", module: null, logicalPath };
    if (COLLECTION.test(segs[0])) {
        // A file directly in a collection belongs to no module.
        if (segs.length < 3) return { kind: "collection", collection: segs[0], module: null, logicalPath };
        return { kind: "module", collection: segs[0], module: segs[1], logicalPath };
    }
    if (segs[0] === "config") return { kind: "config", collection: null, module: null, logicalPath };
    return { kind: "root", collection: null, module: null, logicalPath };
}
