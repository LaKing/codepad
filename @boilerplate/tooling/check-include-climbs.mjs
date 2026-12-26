#!/usr/bin/env node
// @DOC Boot-free check that a wired file reads its module's include/ through the module context (this.x) and does not import it by a climbing path (../include/x.mjs).
// @gate-scope tree: an application's modules follow the same rule, so offline-gates.mjs --framework runs this on the root, application included.
//
// The rule and its exceptions: @boilerplate/documentation.md § Includes. Judged are the written imports of .mjs files under the
// directories of WIRED (with any @<suffix>). Not a violation: an import whose binding is used while the file loads, where no
// context exists yet (a top-level constant, a re-export), or in a named export, which its caller may call without the context.
//
// Existing files are frozen, one path per line: the framework's in check-include-climbs.allow.txt beside this file with CEILING
// below, an application's in include-climbs.allow.txt at its root (application-allow-lists.mjs). A listed file is not judged
// further; a list only shrinks, so a fixed file leaves it and CEILING goes down with it. Never add a line.
//
// Usage: node @boilerplate/tooling/check-include-climbs.mjs [--list]    (this project root; --list prints every such file)
// Exit codes: 0 clean, 1 a violation or a list problem, 2 the tree could not be vetted (unparsable file).

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadParser } from "./import-specifiers.mjs";
import { moduleOf, resolveTarget, walk } from "./import-sites.mjs";
import { readAllowList } from "./allow-list-ratchet.mjs";
import { applyApplicationLists, exitIfUnreadable, pathOwner, readApplicationLists } from "./application-allow-lists.mjs";
import { readFrameworkCollections } from "./module-dirs-allow.mjs";

const SELF = fs.realpathSync(fileURLToPath(import.meta.url));
const ALLOW_FILE = path.join(path.dirname(SELF), "check-include-climbs.allow.txt");
const WIRED = new Set(["hooks", "run", "rpc", "aid", "store", "documents"]);
const FUNCTIONS = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);
export const CEILING = 213;

// The import bindings a file uses outside its handler: in no function, or in the function of a named export.
function contextFree(parser, ast) {
    const names = new Set();
    parser.walk.fullAncestor(ast, (node, ancestors) => {
        if (node.type !== "Identifier" || ancestors.some((a) => a.type === "ImportDeclaration")) return;
        const outer = ancestors.findIndex((a) => FUNCTIONS.has(a.type));
        if (outer < 0 || ancestors.slice(0, outer).some((a) => a.type === "ExportNamedDeclaration")) names.add(node.name);
    });
    // Specifiers of `export { x }` are not visited as identifiers.
    for (const node of ast.body) if (node.type === "ExportNamedDeclaration" && !node.source) for (const s of node.specifiers) names.add(s.local.name);
    return names;
}

export function climbsOf(parser, root, file, rel) {
    const parts = rel.split("/");
    if (!WIRED.has(parts[2]?.split("@")[0]) || parts.length < 4) return [];
    const options = { ecmaVersion: "latest", sourceType: "module", locations: true, allowHashBang: true, allowAwaitOutsideFunction: true, allowReturnOutsideFunction: true };
    const ast = parser.parse(fs.readFileSync(file, "utf8"), options);
    let free = null;
    const found = [];
    for (const node of ast.body) {
        if (node.type !== "ImportDeclaration" || !node.source.value.startsWith("../")) continue;
        const target = resolveTarget(root, file, node.source.value);
        // Another module's include/ is check-include-imports.mjs's; an include/ below the own wired directory is not climbed to.
        if (target === null || moduleOf(target) !== moduleOf(rel) || !target.split("/").slice(2, -1).includes("include") || target.split("/")[2] === parts[2]) continue;
        free ??= contextFree(parser, ast);
        if (node.specifiers.some((s) => free.has(s.local.name))) continue;
        found.push({ rel, line: node.loc.start.line, specifier: node.source.value });
    }
    return found;
}

function sameFile(a, b) {
    return fs.existsSync(a) && fs.existsSync(b) && fs.realpathSync(a) === fs.realpathSync(b);
}

function findClimbs(parser, root) {
    const files = [];
    const seen = new Set();
    for (const name of fs.readdirSync(root).sort()) if (/-(general|loaders|modules)$/.test(name)) walk(path.join(root, name), files, seen);
    const violations = [];
    const failures = [];
    for (const file of files) {
        const rel = path.relative(root, file).split(path.sep).join("/");
        try {
            violations.push(...climbsOf(parser, root, file, rel));
        } catch (error) {
            failures.push(rel + ": " + error.message);
        }
    }
    return { files: files.length, violations, failures };
}

export function report(parser, root, allowed, applications, { ceiling = CEILING, framework = readFrameworkCollections() } = {}) {
    const { files, violations, failures } = findClimbs(parser, root);
    if (failures.length > 0) return { code: 2, out: [...failures.map((f) => "could not parse " + f), "include-climbs: the tree could not be vetted — this is not a pass"] };
    const listed = new Set(allowed);
    const isFramework = (rel) => framework.has(rel.split("/")[0]);
    const app = applyApplicationLists(
        "include-climbs",
        applications,
        violations.filter((v) => !(isFramework(v.rel) && listed.has(v.rel))),
        { keyOf: (v) => v.rel, ownerOf: pathOwner(root) },
    );
    const climbing = new Set(violations.map((v) => v.rel));
    // An application links only some collections, and may hold an own copy of a file: an entry is stale only when the root's
    // file is the one of this framework.
    const stale = allowed.filter((rel) => !climbing.has(rel) && sameFile(path.join(root, rel), path.join(path.dirname(SELF), "../..", rel)));
    const out = [
        ...app.unlisted.map((v) => v.rel + ":" + v.line + " imports " + v.specifier + ": module.mjs imports it and returns it, this file reads this.x"),
        ...stale.map((rel) => "stale entry of " + path.basename(ALLOW_FILE) + " (remove it and lower CEILING): " + rel),
        ...app.failures,
    ];
    if (allowed.length !== ceiling) out.push(path.basename(ALLOW_FILE) + " holds " + allowed.length + " entries, CEILING is " + ceiling + ": the list only shrinks, and CEILING with it");
    if (out.length === 0) return { code: 0, out: [...app.info, "include-climbs OK (" + files + " files, " + climbing.size + " frozen)"] };
    out.push("include-climbs FAILED (" + app.unlisted.length + " new import(s), " + stale.length + " stale)");
    return { code: 1, out: [...out, "  the rule and its exceptions: @boilerplate/documentation.md § Includes"] };
}

// argv[1] keeps the typed path while the ESM main entry is a realpath, so an uplinked @boilerplate still runs the CLI body.
function isEntryPoint() {
    try {
        return SELF === fs.realpathSync(path.resolve(process.argv[1]));
    } catch {
        return false;
    }
}

if (isEntryPoint()) {
    const parser = loadParser();
    if (parser === null) {
        const child = spawnSync(process.execPath, ["--expose-internals", ...process.execArgv, ...process.argv.slice(1)], { stdio: "inherit" });
        process.exit(child.status ?? 2);
    }
    const root = process.cwd();
    if (process.argv.includes("--list")) {
        const { violations, failures } = findClimbs(parser, root);
        for (const failure of failures) process.stderr.write("could not parse " + failure + "\n");
        for (const rel of new Set(violations.map((v) => v.rel))) process.stdout.write(rel + "\n");
        process.exit(failures.length > 0 ? 2 : 0);
    }
    const application = readApplicationLists("include-climbs", [root]);
    exitIfUnreadable("include-climbs", application.failures);
    const { code, out } = report(parser, root, readAllowList(ALLOW_FILE), application.lists);
    for (const line of out) process.stdout.write(line + "\n");
    process.exit(code);
}
