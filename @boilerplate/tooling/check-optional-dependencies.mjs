#!/usr/bin/env node
// @DOC Boot-free check that no module branches on whether another module or a ß factory is present, and that no impose is conditional, against a shrink-only allow-list.
//
// The framework has no optional dependencies: a module present in an application is needed there,
// and its dependencies are hard, declared with unconditional imposes. Code that asks whether another
// module or factory exists is an optional dependency. The module map, the file walk and the factory
// map are namespace-scan's (as in check-service-factory-imposes.mjs); the predicates live in
// optional-dependency-sites.mjs. A site is printed as `file:line <kind> <subject> in <module>`.
//
// Equivalent forms (what is reported):
//   module-listing      ß.modules() or ß.ModuleManager.listModules(), or a const/let bound directly to
//                       one, followed by .includes .indexOf .lastIndexOf .some .every .find .findIndex
//                       .findLast .findLastIndex(…), or new Set(<listing>).has(…)
//   lenient-ingress     <x>.ingress.<name> / <x>.ingress["name"]: the property form returns undefined for
//                       an unknown module (module-manager.mjs makeIngress); call/apply/bind and the
//                       module's own name are not counted
//   module-marker       ß.module.X / ß.module["X"] / ß.module("X") in a truth position: a marker is always
//                       truthy, so this is a presence test that cannot work
//   kernel-read         ß.ModuleManager.getModuleContext/getModuleExports("<other>") or
//                       resolveRunner(kind, "<other>", …) in a truth position or directly ?.-dereferenced
//   factory             ß.<f> or ß["<f>"] owned by another module in a truth position or directly
//                       ?.-dereferenced (?.x, ?.[x], ?.()); a direct alias of one (const x = ß.f,
//                       const { f: x } = ß) used so; "f" in ß, Object.hasOwn(ß, "f"), Reflect.has(ß, "f"),
//                       ß.hasOwnProperty("f"), Object.prototype.hasOwnProperty.call(ß, "f")
//   conditional-impose  this.impose(…) reached only on some paths of its own function: an if/else or
//                       ternary branch, the right operand of && || ??, the right side of &&= ||= ??=, a
//                       switch case, the body or update of for/for-in/for-of/while, a catch clause, an
//                       optional impose (this.impose?.(…), this?.impose(…)), an argument or computed key
//                       that a ?. link of the same chain may skip (a?.b(this.impose(…)),
//                       a?.b.c(this.impose(…)), a?.[this.impose(…)]), a default value, or any statement
//                       after an earlier sibling (in any enclosing block) holding a return or throw (not in
//                       a nested function) or a labelled break/continue
// A truth position is the test of if/?:/while/do/for, the operand of ! or typeof, a ==/!=/===/!== against
// null/undefined/void, the left operand of && || ??, a non-final link of a || / ?? chain, or the right
// operand of an && that is itself tested. The factories are namespace-scan's map plus every ß.<name> = …
// global assigned in exactly one module's non-selftest files; kernel substrate owners are excluded from
// both, as in buildFactoryMap, and so is every global the kernel substrate publishes as a ß.<name>.mjs
// file (@boilerplate core or a kernel owner module): a stub harness that reassigns one (selftest-cli's
// harness/) does not make it that module's factory.
//
// Not reported, and why each is not an equivalent presence test:
//   - a module's own factory or own name: no dependency on another module;
//   - kernel substrate globals: loaded before every module in every application;
//   - a factory as the final fallback value (x || ß.f): used, not tested;
//   - hook presence (ß.hooks.x ?): a hook names no provider module; handlers are check-hook-declarations';
//   - null checks on an IoC holder a higher module fills at a boot step: the sanctioned inversion;
//   - non-literal names (ß[name], getModuleContext(name)): they name no module; namespace-scan's audited
//     dynamic dispatch;
//   - enumerations of the listing (for-of, map, forEach, filter, length): they visit every loaded module;
//   - aliases beyond a direct binding in the same file (parameters, properties, reassignment, other
//     files): following them is data flow, which a syntactic check cannot decide in general;
//   - an implicit throw before an impose: it aborts the function, it is not a branch the code chooses;
//   - a do-while body: it runs at least once;
//   - browser code (vue/, vue@*/, *.vue/, browser-scenarios/): its ß is the client namespace.
//
// Usage:
//   node @boilerplate/tooling/check-optional-dependencies.mjs            # this project root
//   node @boilerplate/tooling/check-optional-dependencies.mjs <root>...  # every ß.REPOSITORIES entry
//   node @boilerplate/tooling/check-optional-dependencies.mjs --list     # every site's entry, deduplicated
//
// An application's own known sites: <gate>.allow.txt at a scanned root (application-allow-lists.mjs).
//
// Exit codes: 0 clean, 1 a site outside the allow-list, an entry outside the census, a stale entry or a
// count off CEILING, 2 the tree could not be vetted (unparsable file, no module found).

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadParser } from "./import-specifiers.mjs";
import { censusDigest, readAllowList } from "./check-relative-imports.mjs";
import { parse } from "./check-service-factory-imposes.mjs";
import { assignedGlobals, findSites } from "./optional-dependency-sites.mjs";
import { applyApplicationLists, exitIfUnreadable, moduleOwner, readApplicationLists } from "./application-allow-lists.mjs";

const SELF = fs.realpathSync(fileURLToPath(import.meta.url));
const ALLOW_FILE = path.join(path.dirname(SELF), "check-optional-dependencies.allow.txt");
const SCAN = path.join(path.dirname(SELF), "../../@system-modules/namespace-scan/run/scan.mjs");
const BROWSER = (segment) => segment === "vue" || segment.startsWith("vue@") || segment.endsWith(".vue") || segment === "browser-scenarios";

// The ratchet, as in check-relative-imports.mjs. CEILING: the allow-list holds exactly this many
// entries; a fix removes its entry and lowers CEILING. CENSUS: the first 12 hex digits of the SHA-256
// of every entry of the census frozen on 2026-10-14, so an exception cannot be swapped for a new one at
// equal count. A fix removes its digest too.
// Decision (2026-11-14): the census extension of 2026-11-12 (debug-logging's ß.selftestRoute and ß.context
// guards) is closed. Those guards test kernel substrate globals, which the fallback had attributed to
// selftest-cli because its harness reassigns them; with kernel-published names excluded from the fallback
// both entries went stale and were removed with their digests.
export const CEILING = 13;
const CENSUS = [
    "46c580ad1752",
    "36d9f2e4ed83",
    "4549a59bea66",
    "4249a6d038bd",
    "f7bc5e2a7ead",
    "1b592a59596e",
    "f002bfd85415",
    "301a10fc8812",
    "2cd0246d49fd",
    "266c5d16d2a2",
    "5f2b3fb34bbe",
    "7ed2603a9bbc",
    "84b57c3db0e0",
];

// The globals the kernel substrate publishes, by file name (ß.<name>.mjs): @boilerplate core under each root,
// and every kernel owner module. Loaded before every module, so never a dependency on another module.
function kernelGlobals(roots, modules, walkFiles, isKernelFactoryOwner) {
    const list = [];
    for (const root of roots) walkFiles(path.join(root, "@boilerplate"), list);
    for (const [module, info] of modules) if (isKernelFactoryOwner(module)) walkFiles(info.dir, list);
    const names = new Set();
    for (const file of list) {
        const match = /^ß\.(.+)\.mjs$/.exec(path.basename(file));
        if (match) names.add(match[1]);
    }
    return names;
}

export async function findViolations(parser, roots) {
    const { walkFiles, buildModuleMap, buildFactoryMap, isKernelFactoryOwner } = await import(pathToFileURL(SCAN).href);
    const modules = buildModuleMap(roots);
    const factories = buildFactoryMap(modules);
    const kernel = kernelGlobals(roots, modules, walkFiles, isKernelFactoryOwner);
    const failures = [];
    const files = [];
    const assigned = new Map();
    for (const [module, info] of [...modules].sort((a, b) => a[0].localeCompare(b[0]))) {
        const list = [];
        walkFiles(info.dir, list);
        list.sort();
        for (const file of list) {
            const segments = path.relative(info.dir, file).split(path.sep);
            if (segments.slice(0, -1).some(BROWSER)) continue;
            const rel = path.relative(process.cwd(), file).split(path.sep).join("/");
            let ast;
            try {
                ast = parse(parser, fs.readFileSync(file, "utf8"));
            } catch (error) {
                failures.push(rel + ": " + error.message);
                continue;
            }
            files.push({ module, rel, ast });
            if (segments[0].startsWith("selftest") || isKernelFactoryOwner(module)) continue;
            for (const name of assignedGlobals(parser, ast)) if (!factories.has(name) && !kernel.has(name)) assigned.set(name, (assigned.get(name) ?? new Set()).add(module));
        }
    }
    const owner = (name) => factories.get(name) ?? (assigned.get(name)?.size === 1 ? [...assigned.get(name)][0] : undefined);
    const sites = [];
    for (const { module, rel, ast } of files) for (const site of findSites(parser, ast, module, owner)) sites.push({ ...site, module, rel });
    return { modules: modules.size, files: files.length, sites, failures, ownerOf: moduleOwner(modules) };
}

const entryOf = (site) => site.module + " " + site.kind + " " + site.subject;

// An entry is "<module> <kind> <subject>": module names are globally unique, so the entry holds on every
// root and survives edits that move a site. All sites of an entry's triple are covered by it.
export function report(scan, allowEntries, applications = []) {
    const { modules, files, sites, failures } = scan;
    const out = [];
    const err = [];
    if (failures.length > 0 || modules === 0) {
        err.push(...failures.map((failure) => "could not parse " + failure));
        if (modules === 0) err.push("no module found under the given root(s)");
        err.push("optional-dependencies: the tree could not be vetted — this is not a pass");
        return { code: 2, out, err };
    }

    const entries = new Set(sites.map(entryOf));
    const allowed = new Set(allowEntries);
    const rest = sites.filter((site) => !allowed.has(entryOf(site)));
    const app = applyApplicationLists("optional-dependencies", applications, rest, { keyOf: entryOf, ownerOf: scan.ownerOf });
    const unlisted = app.unlisted;
    const stale = [...allowed].filter((entry) => !entries.has(entry));
    const census = new Map();
    for (const digest of CENSUS) census.set(digest, (census.get(digest) ?? 0) + 1);
    const added = allowEntries.filter((entry) => {
        const left = census.get(censusDigest(entry)) ?? 0;
        census.set(censusDigest(entry), left - 1);
        return left <= 0;
    });

    for (const site of unlisted) out.push(site.rel + ":" + site.line + " " + site.kind + " " + site.subject + " in " + site.module + " (" + site.detail + ")");
    for (const entry of added) out.push("allow-list entry outside the frozen census (the list may only shrink; make the dependency hard instead): " + entry);
    for (const entry of stale) out.push("stale allow-list entry (no such site any more; remove it and its digest, and lower CEILING): " + entry);
    if (allowEntries.length > CEILING) out.push("allow-list grew: " + allowEntries.length + " entries over CEILING " + CEILING + " — it may only shrink");
    if (allowEntries.length < CEILING && stale.length === 0) out.push("allow-list shrank to " + allowEntries.length + ": lower CEILING in " + path.basename(SELF) + " to match");
    out.push(...app.failures);

    const failed = out.length > 0;
    out.push(...app.info);
    if (!failed) {
        const allowedSites = sites.length + " sites in " + entries.size + " allow-listed entries of CEILING " + CEILING;
        out.push("optional-dependencies OK (" + modules + " modules, " + files + " files; " + allowedSites + ")");
        return { code: 0, out, err };
    }
    out.push("optional-dependencies FAILED (" + unlisted.length + " site(s) unlisted, " + added.length + " entr(ies) outside the census, " + stale.length + " stale)");
    out.push("  there are no optional dependencies: make the dependency hard (an unconditional impose or ingress), or move the code into a module that has it");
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
    const args = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
    const roots = args.length > 0 ? args.map((a) => path.resolve(a)) : [process.cwd()];
    const scan = await findViolations(parser, roots);
    if (process.argv.includes("--list")) {
        for (const failure of scan.failures) process.stderr.write("could not parse " + failure + "\n");
        for (const entry of new Set(scan.sites.map(entryOf))) process.stdout.write(entry + "\n");
        process.exit(scan.failures.length > 0 ? 2 : 0);
    }
    const application = readApplicationLists("optional-dependencies", roots);
    exitIfUnreadable("optional-dependencies", application.failures);
    const { code, out, err } = report(scan, readAllowList(ALLOW_FILE), application.lists);
    for (const line of err) process.stderr.write(line + "\n");
    for (const line of out) process.stdout.write(line + "\n");
    process.exit(code);
}
