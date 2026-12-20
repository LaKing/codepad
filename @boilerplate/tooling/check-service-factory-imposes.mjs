#!/usr/bin/env node
// @DOC Boot-free check that a module calling a service factory ß.<name>( declares it with this.impose(ß.<name>), against a shrink-only allow-list.
//
// "Service factory" is namespace-scan's definition, imported, not restated: a ß.<name> global
// defined by a ß.<name>.mjs primitive in a module that is not kernel/stdlib substrate
// (buildFactoryMap in @system-modules/namespace-scan/run/scan.mjs). The module map and the file
// walk are the scan's too, so this check sees exactly the modules and files the boot gate sees.
//
// The unit is the module: a direct call ß.<name>(…) or ß.<name>?.(…) in any of its files needs
// this.impose(ß.<name>) in one of its files that is visible where the call runs. Only this.impose
// records the module -> resource relation (module-manager.mjs), and only for its first argument:
// this.impose(ß.id, ß.database) declares ß.id alone. ß.impose and this.impose(this.ingress(ß.module.X))
// do not name the factory, so they do not match. A module calling its own factory needs nothing. Thread
// and mode suffixes are not compared: an impose in module@admin.mjs covers a call in run@servers/.
//
// Visibility: an impose in a file under a selftest*/ directory runs only when that test runs, so it
// covers the calls of the module's selftests and never a call in production code (any other file);
// a production call needs an impose outside selftest*/, which covers the selftests as well. A pair only
// selftests use may therefore be imposed in the test body (the module's module.md says so).
//
// browser-scenarios/ is not scanned, while check-relative-imports.mjs does scan it; the difference is
// intended. This rule asks for a declaration in a module context: browser-scenarios/ files are loaded by
// the standalone browser-check runner (@system-modules/playwright/tooling/browser-check.mjs), and their
// ß.<factory>( calls are check.evaluate() sources the operator CLI runs on an instance thread, so no
// this.impose could declare them. Where a file lives and what it imports needs no module context, so the
// import rule holds there as everywhere. Not scanning is no exemption for selftest*/, tooling/ or harness/:
// those files belong to their module and are checked.
//
// Usage:
//   node @boilerplate/tooling/check-service-factory-imposes.mjs            # this project root
//   node @boilerplate/tooling/check-service-factory-imposes.mjs <root>...  # every ß.REPOSITORIES entry
//   node @boilerplate/tooling/check-service-factory-imposes.mjs --list     # every violation in allow-list form
// An application's own known violations: <gate>.allow.txt at a scanned root (application-allow-lists.mjs).
//
// Exit codes: 0 clean, 1 a violation outside the allow-list, an entry outside the census, a stale
// entry or a count off CEILING, 2 the tree could not be vetted (unparsable file, no module found).

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadParser } from "./import-specifiers.mjs";
import { censusDigest, readAllowList } from "./check-relative-imports.mjs";
import { applyApplicationLists, exitIfUnreadable, moduleOwner, readApplicationLists } from "./application-allow-lists.mjs";

const SELF = fs.realpathSync(fileURLToPath(import.meta.url));
const ALLOW_FILE = path.join(path.dirname(SELF), "check-service-factory-imposes.allow.txt");
const SCAN = path.join(path.dirname(SELF), "../../@system-modules/namespace-scan/run/scan.mjs");

// The ratchet, as in check-relative-imports.mjs. CEILING: the allow-list holds exactly this many
// entries; a fix removes its entry and lowers CEILING. CENSUS: the first 12 hex digits of the
// SHA-256 of every remaining entry of the census frozen on 2026-10-04, so an exception cannot be
// swapped for a new one at equal count. Neither is ever extended; a fix removes its digest too.
export const CEILING = 0;
const CENSUS = [];

// isFactory, isThisImpose and parse are also check-factory-closure.mjs's, so both checks read a call site alike.
export const isFactory = (node, factories) =>
    node?.type === "MemberExpression" && !node.computed && node.object?.type === "Identifier" && node.object.name === "ß" && factories.has(node.property?.name);

export const isThisImpose = (callee) => callee?.type === "MemberExpression" && !callee.computed && callee.object?.type === "ThisExpression" && callee.property?.name === "impose";

// Script snippets (CLI runbooks) use a top-level return; the scan accepts them the same way.
export function parse(parser, source) {
    const options = { ecmaVersion: "latest", sourceType: "module", locations: true, allowHashBang: true };
    try {
        return parser.parse(source, options);
    } catch {
        return parser.parse(source, { ...options, allowReturnOutsideFunction: true });
    }
}

// "test" for a file under a selftest*/ directory of its module, "code" otherwise: the same split as
// check-raw-driver-access.mjs's scope (its browser-scenarios/ half never reaches this check). The split
// says where an impose is visible, not which paths are exempt: every scope's calls are checked.
function scopeOf(dir, file) {
    const parts = path.relative(dir, path.dirname(file)).split(path.sep);
    return parts.some((part) => part.startsWith("selftest")) ? "test" : "code";
}

export async function findViolations(parser, roots) {
    const { walkFiles, buildModuleMap, buildFactoryMap } = await import(pathToFileURL(SCAN).href);
    const modules = buildModuleMap(roots);
    const factories = buildFactoryMap(modules);
    const names = new Set(factories.keys());
    const violations = [];
    const failures = [];
    let files = 0;
    for (const [module, info] of [...modules].sort((a, b) => a[0].localeCompare(b[0]))) {
        const list = [];
        walkFiles(info.dir, list);
        list.sort();
        const calls = [];
        const imposed = { code: new Set(), test: new Set() };
        for (const file of list) {
            // No module context to declare an edge in (header: browser-scenarios/).
            if (file.split(path.sep).includes("browser-scenarios")) continue;
            files++;
            const rel = path.relative(process.cwd(), file).split(path.sep).join("/");
            const scope = scopeOf(info.dir, file);
            let ast;
            try {
                ast = parse(parser, fs.readFileSync(file, "utf8"));
            } catch (error) {
                failures.push(rel + ": " + error.message);
                continue;
            }
            parser.walk.full(ast, (node) => {
                if (node.type !== "CallExpression") return;
                if (isFactory(node.callee, names)) calls.push({ rel, line: node.loc.start.line, factory: node.callee.property.name, scope });
                if (isThisImpose(node.callee) && isFactory(node.arguments[0], names)) imposed[scope].add(node.arguments[0].property.name);
            });
        }
        for (const call of calls) {
            if (factories.get(call.factory) === module || imposed.code.has(call.factory)) continue;
            if (call.scope === "test" && imposed.test.has(call.factory)) continue;
            violations.push({ ...call, module, testOnly: imposed.test.has(call.factory) });
        }
    }
    return { modules: modules.size, files, factories: names.size, violations, failures, ownerOf: moduleOwner(modules) };
}

// An entry is "<module> ß.<factory>": module names are globally unique, so the entry holds on every
// root and survives edits that move a call. All call sites of an entry's pair are covered by it.
export function report(scan, allowEntries, applications = []) {
    const { modules, files, factories, violations, failures } = scan;
    const out = [];
    const err = [];
    if (failures.length > 0 || modules === 0) {
        err.push(...failures.map((failure) => "could not parse " + failure));
        if (modules === 0) err.push("no module found under the given root(s)");
        err.push("service-factory-imposes: the tree could not be vetted — this is not a pass");
        return { code: 2, out, err };
    }

    const pairs = new Set(violations.map((v) => v.module + " ß." + v.factory));
    const allowed = new Set(allowEntries);
    const keyOf = (v) => v.module + " ß." + v.factory;
    const rest = violations.filter((v) => !allowed.has(keyOf(v)));
    const app = applyApplicationLists("service-factory-imposes", applications, rest, { keyOf, ownerOf: scan.ownerOf });
    const unlisted = app.unlisted;
    const stale = [...allowed].filter((entry) => !pairs.has(entry));
    const census = new Map();
    for (const digest of CENSUS) census.set(digest, (census.get(digest) ?? 0) + 1);
    const added = allowEntries.filter((entry) => {
        const left = census.get(censusDigest(entry)) ?? 0;
        census.set(censusDigest(entry), left - 1);
        return left <= 0;
    });

    const missing = (v) => (v.testOnly ? "a production-visible this.impose(ß." + v.factory + ") (it is imposed only in a selftest)" : "this.impose(ß." + v.factory + ")");
    for (const v of unlisted) out.push(v.rel + ":" + v.line + " ß." + v.factory + "( in " + v.module + " without " + missing(v));
    for (const entry of added) out.push("allow-list entry outside the frozen census (the list may only shrink; add the impose instead): " + entry);
    for (const entry of stale) out.push("stale allow-list entry (the module imposes it or no longer calls it; remove it and lower CEILING): " + entry);
    if (allowEntries.length > CEILING) out.push("allow-list grew: " + allowEntries.length + " entries over CEILING " + CEILING + " — it may only shrink; add the impose instead");
    if (allowEntries.length < CEILING && stale.length === 0) out.push("allow-list shrank to " + allowEntries.length + ": lower CEILING in " + path.basename(SELF) + " to match");
    out.push(...app.failures);

    const failed = out.length > 0;
    out.push(...app.info);
    if (!failed) {
        const allowedSites = violations.length + " call sites in " + pairs.size + " allow-listed module/factory pairs";
        out.push("service-factory-imposes OK (" + modules + " modules, " + files + " files, " + factories + " factories; " + allowedSites + " of CEILING " + CEILING + ")");
        return { code: 0, out, err };
    }
    out.push("service-factory-imposes FAILED (" + unlisted.length + " call site(s) unlisted, " + added.length + " entr(ies) outside the census, " + stale.length + " stale)");
    out.push("  a module that calls a service factory ß.<name>( declares it with this.impose(ß.<name>), e.g. in module.mjs");
    return { code: 1, out, err };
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
    const roots = args.length > 0 ? args.map((a) => path.resolve(a)) : [process.cwd()];
    const scan = await findViolations(parser, roots);
    if (process.argv.includes("--list")) {
        for (const failure of scan.failures) process.stderr.write("could not parse " + failure + "\n");
        for (const entry of new Set(scan.violations.map((v) => v.module + " ß." + v.factory))) process.stdout.write(entry + "\n");
        process.exit(scan.failures.length > 0 ? 2 : 0);
    }
    const application = readApplicationLists("service-factory-imposes", roots);
    exitIfUnreadable("service-factory-imposes", application.failures);
    const { code, out, err } = report(scan, readAllowList(ALLOW_FILE), application.lists);
    for (const line of err) process.stderr.write(line + "\n");
    for (const line of out) process.stdout.write(line + "\n");
    process.exit(code);
}
