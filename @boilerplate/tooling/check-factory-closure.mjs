#!/usr/bin/env node
// @DOC Boot-free check that the modules an application loads call and impose only service factories that some loaded module defines.
// @gate-scope tree: the rule concerns the whole composition, so offline-gates.mjs --framework runs this on the root, application included.
//
// The question it answers: an application links a subset of the framework (a database-less one links no
// @database-modules). Does any module it loads still call or impose a factory none of them defines? An
// impose of a missing factory stops the boot (exit 108); a call fails when it runs. Neither shows before a
// boot of that application, and that tree is the one that cannot be booted to find out.
//
// "Service factory" is namespace-scan's definition (buildFactoryMap in @system-modules/namespace-scan),
// as in check-service-factory-imposes.mjs, whose call-site predicates this check imports. The catalogue
// is every factory of the framework holding this file plus the given roots; the loaded set is every
// module under the roots, narrowed to the --only collections when given. A factory is MISSING when its
// owner is not loaded.
//
// Hard dependency: a loaded module whose entrypoint (module.mjs or module@<suffix>.mjs, directly in the
// module directory) imposes a missing factory as a top-level statement of its default export cannot be
// loaded at all — its boot exits 108 — so it is excluded and named in the output. Excluding it can make
// more factories missing, so this repeats until nothing changes. A guarded impose (`if (ß.x)`, `&&`, a
// ternary, a nested function) is not a hard dependency, and counts as a violation below. The rule assumes
// that an application loading a module also runs the threads its entrypoints target.
//
// Every remaining module, in every file the scan walks (selftests, tooling/ and browser-scenarios/
// included), must neither call ß.<x>(…) / ß.<x>?.(…) nor this.impose(ß.<x>) a missing factory, whether
// the code runs at boot or later.
//
// Usage:
//   node @boilerplate/tooling/check-factory-closure.mjs                                   # this project root
//   node @boilerplate/tooling/check-factory-closure.mjs <root>...                         # an application checkout
//   node @boilerplate/tooling/check-factory-closure.mjs --only <collection>... [<root>]   # a collection subset
//
// Exit codes: 0 clean, 1 a loaded module calls or imposes a missing factory, 2 the tree could not be
// vetted (unparsable file, no module found).

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadParser } from "./import-specifiers.mjs";
import { isFactory, isThisImpose, parse } from "./check-service-factory-imposes.mjs";

const SELF = fs.realpathSync(fileURLToPath(import.meta.url));
const FRAMEWORK = path.resolve(path.dirname(SELF), "../..");
const SCAN = path.join(FRAMEWORK, "@system-modules/namespace-scan/run/scan.mjs");
const ENTRYPOINT = /^module(@[^/]*)?\.mjs$/;

// `this.impose(ß.x)` (or `await …`, or a const initialised with it) as a statement of the default export's body.
function topLevelImposes(ast, names) {
    const declaration = ast.body.find((node) => node.type === "ExportDefaultDeclaration")?.declaration;
    const body = declaration?.body?.type === "BlockStatement" ? declaration.body.body : [];
    const found = [];
    for (const statement of body) {
        const expressions =
            statement.type === "ExpressionStatement" ? [statement.expression] : statement.type === "VariableDeclaration" ? statement.declarations.map((d) => d.init) : [];
        for (const expression of expressions) {
            const call = expression?.type === "AwaitExpression" ? expression.argument : expression;
            if (call?.type === "CallExpression" && isThisImpose(call.callee) && isFactory(call.arguments[0], names))
                found.push({ line: call.loc.start.line, factory: call.arguments[0].property.name });
        }
    }
    return found;
}

export async function findViolations(parser, roots, only = []) {
    const { walkFiles, buildModuleMap, buildFactoryMap } = await import(pathToFileURL(SCAN).href);
    const all = buildModuleMap([FRAMEWORK, ...roots]);
    const catalogue = buildFactoryMap(all);
    const names = new Set(catalogue.keys());
    const loaded = new Map([...buildModuleMap(roots)].filter(([, info]) => only.length === 0 || only.includes(info.collection)));
    const failures = [];
    const sites = new Map();
    const hard = new Map();
    let files = 0;
    for (const [module, info] of loaded) {
        const list = [];
        walkFiles(info.dir, list);
        list.sort();
        const calls = [];
        const entry = [];
        for (const file of list) {
            files++;
            const rel = path.relative(process.cwd(), file).split(path.sep).join("/");
            let ast;
            try {
                ast = parse(parser, fs.readFileSync(file, "utf8"));
            } catch (error) {
                failures.push(rel + ": " + error.message);
                continue;
            }
            parser.walk.full(ast, (node) => {
                if (node.type !== "CallExpression") return;
                if (isFactory(node.callee, names)) calls.push({ rel, line: node.loc.start.line, factory: node.callee.property.name, kind: "call" });
                if (isThisImpose(node.callee) && isFactory(node.arguments[0], names))
                    calls.push({ rel, line: node.loc.start.line, factory: node.arguments[0].property.name, kind: "impose" });
            });
            if (path.dirname(file) === info.dir && ENTRYPOINT.test(path.basename(file))) for (const site of topLevelImposes(ast, names)) entry.push({ rel, ...site });
        }
        sites.set(module, calls);
        hard.set(module, entry);
    }

    const loadable = new Set(loaded.keys());
    const present = () => new Set([...catalogue].filter(([, owner]) => loadable.has(owner)).map(([name]) => name));
    const excluded = new Map();
    for (;;) {
        const defined = present();
        const drop = [...loadable].filter((module) => hard.get(module).some((site) => !defined.has(site.factory)));
        if (drop.length === 0) break;
        for (const module of drop) {
            const sites = hard.get(module).filter((site) => !defined.has(site.factory));
            excluded.set(module, sites);
            loadable.delete(module);
        }
    }
    const defined = present();
    const missing = [...names].filter((name) => !defined.has(name));
    const violations = [];
    for (const module of [...loadable].sort()) {
        for (const site of sites.get(module)) {
            if (defined.has(site.factory)) continue;
            const owner = catalogue.get(site.factory);
            violations.push({ ...site, module, owner, collection: all.get(owner)?.collection ?? "?" });
        }
    }
    return { modules: loaded.size, loadable: loadable.size, files, missing: missing.length, excluded, violations, failures };
}

export function report(scan) {
    const { modules, loadable, files, missing, excluded, violations, failures } = scan;
    const out = [];
    const err = [];
    if (failures.length > 0 || modules === 0) {
        err.push(...failures.map((failure) => "could not parse " + failure));
        if (modules === 0) err.push("no module found under the given root(s)");
        err.push("factory-closure: the tree could not be vetted — this is not a pass");
        return { code: 2, out, err };
    }
    for (const [module, sites] of [...excluded].sort((a, b) => a[0].localeCompare(b[0])))
        out.push("excluded (hard dependency): " + module + " — " + sites.map((s) => s.rel + ":" + s.line + " ß." + s.factory).join(", "));
    for (const v of violations) out.push(v.rel + ":" + v.line + " " + v.kind + " ß." + v.factory + " (owner " + v.owner + ", " + v.collection + ") in " + v.module);
    const counts = loadable + " loadable of " + modules + " modules, " + files + " files; " + missing + " factories missing; " + excluded.size + " excluded by a hard dependency";
    if (violations.length === 0) {
        out.push("factory-closure OK (" + counts + ")");
        return { code: 0, out, err };
    }
    out.push("factory-closure FAILED (" + violations.length + " call/impose site(s) of a missing factory; " + counts + ")");
    out.push("  a module an application loads may call or impose only factories a loaded module defines; move the part that needs the factory into a module that imposes it");
    return { code: 1, out, err };
}

// Same entry-point test as check-service-factory-imposes.mjs: argv[1] keeps the typed path while the ESM
// main entry is a realpath, so an uplinked @boilerplate would otherwise skip the CLI body and pass silently.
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
    const args = process.argv.slice(2);
    const only = [];
    const roots = [];
    for (let i = 0; i < args.length; i++) {
        if (args[i] === "--only") only.push(args[++i]);
        else roots.push(path.resolve(args[i]));
    }
    const { code, out, err } = report(await findViolations(parser, roots.length > 0 ? roots : [process.cwd()], only));
    for (const line of err) process.stderr.write(line + "\n");
    for (const line of out) process.stdout.write(line + "\n");
    process.exit(code);
}
