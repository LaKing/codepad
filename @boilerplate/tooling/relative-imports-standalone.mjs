// @DOC The `@standalone-core-import <reason>` tag of check-relative-imports.mjs: which module files may import @boilerplate/core/ because they run outside the framework.

// A file that runs outside the framework (no thread, so no ß) may import
// @boilerplate/core/ when it declares `// @standalone-core-import <reason>`.
// The tag holds only where the loader never imports: a file directly in the
// module directory other than module*.mjs (core/module-manager.mjs loads those)
// and ß.*.mjs (core/core-loader.mjs), or any file under the module's tooling/
// (operator and offline scripts, read by no loader: check-module-dirs.allow.txt).
// Anywhere else the file is module code, which reaches core through a
// core-published ß global instead.

const TAG = /^[ \t]*\/\/[ \t]*@standalone-core-import(?:[ \t]+(.*))?$/m;
const CORE = "@boilerplate/core/";

// Why the tag cannot hold for this root-relative file, or null.
export function standaloneRefusal(rel, reason) {
    const parts = rel.split("/");
    const name = parts[parts.length - 1];
    const tooling = parts.length > 3 && parts[2] === "tooling";
    if (parts.length !== 3 && !tooling) return "only a file directly in the module directory or under its tooling/ can be standalone";
    if (!tooling && (name.startsWith("module.") || name.startsWith("module@") || name.startsWith("ß."))) return "the loader imports " + name;
    if (reason === "") return "the tag needs a reason";
    return null;
}

// The file's leading comment block (a shebang, blank lines and // lines before the first code): the
// tag counts only there, so tag-shaped text inside a template string or later code never exempts a file.
function header(source) {
    const lines = [];
    for (const line of source.split("\n")) {
        if (/^[ \t]*(\/\/.*|#!.*)?$/.test(line)) lines.push(line);
        else break;
    }
    return lines.join("\n");
}

// { tagged, reason, refusal } for one module file; a tag is honoured when tagged and refusal is null.
export function standaloneTag(rel, source) {
    const match = TAG.exec(header(source));
    if (match === null) return { tagged: false, reason: null, refusal: null };
    const reason = (match[1] ?? "").trim();
    return { tagged: true, reason, refusal: standaloneRefusal(rel, reason) };
}

// Whether a root-relative import target is covered by an honoured tag.
export function isCoreTarget(target) {
    return target !== null && target.startsWith(CORE);
}
