#!/usr/bin/env node
// @DOC Boot-free check that every named export of a run/ or store/ file is a function, the only kind those loaders publish.
//
// The contract is in @boilerplate-loaders/run/module.md and store/module.md: named exports become overlay functions.
// The loaders (@boilerplate-loaders/run/module.mjs, store/module.mjs) only error-log a non-function named export
// ("<name> is not a function definition") on every boot of every thread that loads the file, and drop it.
//
// The files: every .mjs file directly in a module's run/, run@<suffix>/, store/ or store@<suffix>/ directory, as the
// loaders read them (not recursive), every suffix included (a thread, a role, dev or prod), whatever the thread or
// mode of this host. The modules are check-module-names.mjs's inventory. fun/ and rpc/ are not covered: fun/ also
// refuses async named exports, and rpc/ reads only `system` beside the default, so theirs are different rules.
//
// Accepted named exports: a function or class declaration, a variable whose initializer is a function, arrow or
// class expression, and an `export { x }` or `export { x } from` naming such a binding; a relative import or
// re-export is followed to the file that declares it. Refused: a generator (the loaders' type test rejects it),
// any other value (an initializer that only names another binding included), a binding written anywhere in its
// declaring file (the export is live, so the loader would read the new value; shadowing is not resolved), a
// destructuring export, `export *`, and a value from a package or a default import, which cannot be judged here. A constant needed beside the
// procedure is attached to the default export instead (`scanFootguns.PATTERNS`, `StubChatAPI.STUB_AUTHOR`).
//
// Usage:
//   node @boilerplate/tooling/check-run-store-exports.mjs            # this project root
//   node @boilerplate/tooling/check-run-store-exports.mjs <root>...  # every ß.REPOSITORIES entry
//
// Exit codes: 0 clean, 1 a violation (each printed as <file>:<line> <export> <reason>), 2 the tree could not be
// vetted (an uninventoried root, an unreadable directory, an unparsable file, or no run/store file found).

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { inventory } from "./check-module-names.mjs";
import { loadParser } from "./import-specifiers.mjs";

const SELF = fs.realpathSync(fileURLToPath(import.meta.url));
const WIRED_DIR = /^(run|store)(@.+)?$/;

const FUNCTION_NODES = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression", "ClassDeclaration", "ClassExpression"]);

// null when the node is a function value the loaders accept, else the reason.
function refusal(node) {
    if (node === null || node === undefined) return "has no value";
    if (!FUNCTION_NODES.has(node.type)) return "is not a function definition";
    if (node.generator === true) return "is a generator, which the loader's function test rejects";
    return null;
}

// The names a destructuring or assignment pattern binds.
function boundNames(node, out = []) {
    if (node?.type === "Identifier") out.push(node.name);
    else if (node?.type === "ArrayPattern") for (const element of node.elements) boundNames(element, out);
    else if (node?.type === "ObjectPattern") for (const property of node.properties) boundNames(property.type === "RestElement" ? property.argument : property.value, out);
    else if (node?.type === "RestElement") boundNames(node.argument, out);
    else if (node?.type === "AssignmentPattern") boundNames(node.left, out);
    return out;
}

// The line of the first write to `name` anywhere in the file, or null. Conservative, as check-selftest-exports.mjs:
// shadowing is not resolved. An export is a live binding, so the loader reads the value after such a write.
function writeLine(parser, ast, name) {
    let line = null;
    parser.walk.full(ast, (node) => {
        if (line !== null) return;
        const loop = (node.type === "ForInStatement" || node.type === "ForOfStatement") && node.left.type !== "VariableDeclaration";
        const write =
            (node.type === "AssignmentExpression" && boundNames(node.left).includes(name)) ||
            (node.type === "UpdateExpression" && node.argument.type === "Identifier" && node.argument.name === name) ||
            (loop && boundNames(node.left).includes(name));
        if (write) line = node.loc.start.line;
    });
    return line;
}

// The declared value of a top-level binding, or a reason string when the file writes to it later.
function settled(parser, file, ast, name, value) {
    const line = writeLine(parser, ast, name);
    return line === null ? value : "is reassigned at " + path.relative(process.cwd(), file).split(path.sep).join("/") + ":" + line;
}

const parse = (parser, file) => parser.parse(fs.readFileSync(file, "utf8"), { ecmaVersion: "latest", sourceType: "module", locations: true, allowHashBang: true });

// The value node a file exports under `name`, or a reason string. A relative import or re-export is followed into
// the file that declares the value; a bare specifier (a package, node:) is another file this check cannot judge.
function exportedValue(parser, file, name, seen) {
    if (seen.has(file + " " + name)) return "is an import cycle";
    seen.add(file + " " + name);
    const ast = parse(parser, file);
    for (const node of ast.body) {
        if (node.type !== "ExportNamedDeclaration") continue;
        const declaration = node.declaration;
        if ((declaration?.type === "FunctionDeclaration" || declaration?.type === "ClassDeclaration") && declaration.id.name === name)
            return settled(parser, file, ast, name, declaration);
        if (declaration?.type === "VariableDeclaration")
            for (const item of declaration.declarations) if (item.id.type === "Identifier" && item.id.name === name) return settled(parser, file, ast, name, item.init);
        for (const specifier of node.specifiers) {
            if ((specifier.exported.name ?? specifier.exported.value) !== name) continue;
            const local = specifier.local.name ?? specifier.local.value;
            return node.source ? importedValue(parser, file, node.source.value, local, seen) : localValue(parser, file, ast, local, seen);
        }
    }
    return "is not exported by " + file;
}

function importedValue(parser, file, specifier, name, seen) {
    if (!specifier.startsWith("./") && !specifier.startsWith("../")) return "comes from " + specifier + " and cannot be checked";
    const target = fileURLToPath(new URL(specifier, pathToFileURL(file)));
    if (!fs.existsSync(target)) return "comes from the missing file " + specifier;
    return exportedValue(parser, target, name, seen);
}

// The top-level declaration or import binding of a local name: its value node, or a reason string.
function localValue(parser, file, ast, name, seen) {
    for (const node of ast.body) {
        if (node.type === "ImportDeclaration") {
            const specifier = node.specifiers.find((item) => item.local.name === name);
            if (specifier?.type === "ImportSpecifier") return importedValue(parser, file, node.source.value, specifier.imported.name ?? specifier.imported.value, seen);
            if (specifier) return "is a default or namespace import and cannot be checked";
        }
        const declaration = node.type === "ExportNamedDeclaration" ? node.declaration : node;
        if ((declaration?.type === "FunctionDeclaration" || declaration?.type === "ClassDeclaration") && declaration.id?.name === name)
            return settled(parser, file, ast, name, declaration);
        if (declaration?.type !== "VariableDeclaration") continue;
        for (const item of declaration.declarations) if (item.id.type === "Identifier" && item.id.name === name) return settled(parser, file, ast, name, item.init);
    }
    return "is not declared in this file";
}

const judge = (value) => (typeof value === "string" ? value : refusal(value));

// Every refused named export of one file: [{ line, name, reason }].
export function checkFile(parser, file) {
    const ast = parse(parser, file);
    const found = [];
    for (const node of ast.body) {
        const line = node.loc.start.line;
        if (node.type === "ExportAllDeclaration") found.push({ line, name: "*", reason: "re-exports everything from " + node.source.value + ", which cannot be checked" });
        if (node.type !== "ExportNamedDeclaration") continue;
        const declaration = node.declaration;
        if (declaration?.type === "FunctionDeclaration" || declaration?.type === "ClassDeclaration") {
            const reason = judge(settled(parser, file, ast, declaration.id.name, declaration));
            if (reason !== null) found.push({ line, name: declaration.id.name, reason });
        } else if (declaration?.type === "VariableDeclaration") {
            for (const item of declaration.declarations) {
                const reason = item.id.type === "Identifier" ? judge(settled(parser, file, ast, item.id.name, item.init)) : "is a destructuring export";
                if (reason !== null) found.push({ line: item.loc.start.line, name: boundNames(item.id).join(","), reason });
            }
        }
        for (const specifier of node.specifiers) {
            const name = specifier.exported.name ?? specifier.exported.value;
            if (name === "default") continue;
            const local = specifier.local.name ?? specifier.local.value;
            const seen = new Set();
            const reason = judge(node.source ? importedValue(parser, file, node.source.value, local, seen) : localValue(parser, file, ast, local, seen));
            if (reason !== null) found.push({ line, name, reason });
        }
    }
    return found;
}

function wiredFiles(moduleDir, failures) {
    const files = [];
    let names;
    try {
        names = fs.readdirSync(moduleDir).sort();
    } catch (error) {
        failures.push("could not read " + moduleDir + ": " + (error.code ?? error.message));
        return files;
    }
    for (const name of names.filter((entry) => WIRED_DIR.test(entry))) {
        const dir = path.join(moduleDir, name);
        try {
            if (!fs.statSync(dir).isDirectory()) continue;
            for (const file of fs.readdirSync(dir).sort()) if (file.endsWith(".mjs") && fs.statSync(path.join(dir, file)).isFile()) files.push(path.join(dir, file));
        } catch (error) {
            failures.push("could not read " + dir + ": " + (error.code ?? error.message));
        }
    }
    return files;
}

export function findViolations(parser, roots) {
    const { entries, failures } = inventory(roots);
    const violations = [];
    let total = 0;
    for (const { root, collection, module } of entries) {
        for (const file of wiredFiles(path.join(root, collection, module), failures)) {
            total++;
            const rel = path.relative(process.cwd(), file).split(path.sep).join("/");
            try {
                for (const found of checkFile(parser, file)) violations.push({ rel, ...found });
            } catch (error) {
                failures.push("could not parse " + rel + ": " + error.message);
            }
        }
    }
    return { modules: entries.length, total, violations, failures };
}

export function report(scan) {
    const { modules, total, violations, failures } = scan;
    const out = violations.map((v) => v.rel + ":" + v.line + " " + v.name + " " + v.reason);
    if (failures.length > 0 || total === 0) {
        const err = [...failures];
        if (failures.length === 0) err.push("no run/ or store/ file found");
        err.push("run-store-exports: the tree could not be vetted — this is not a pass");
        return { code: 2, out, err };
    }
    const counts = total + " run/store files in " + modules + " modules";
    if (out.length === 0) return { code: 0, out: ["run-store-exports OK (" + counts + ")"], err: [] };
    out.push("run-store-exports FAILED (" + violations.length + " export(s), " + counts + ")");
    out.push("  run/ and store/ publish functions only; attach a constant to the default export (scanFootguns.PATTERNS) or move it out of the wired directory");
    return { code: 1, out, err: [] };
}

// Same entry-point test as check-module-names.mjs: argv[1] keeps the typed path while the ESM main
// entry is a realpath, so an uplinked @boilerplate would otherwise skip the CLI body and pass silently.
function isEntryPoint() {
    const invoked = process.argv[1];
    if (typeof invoked !== "string" || invoked === "") return false;
    try {
        return SELF === fs.realpathSync(path.resolve(invoked));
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
    const args = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
    const { code, out, err } = report(findViolations(parser, args.length > 0 ? args : [process.cwd()]));
    for (const line of err) process.stderr.write(line + "\n");
    for (const line of out) process.stdout.write(line + "\n");
    process.exit(code);
}
