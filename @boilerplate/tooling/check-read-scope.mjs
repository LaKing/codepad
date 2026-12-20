#!/usr/bin/env node
// @DOC Boot-free check that no module evaluates the Read, Reference or Related scope itself: every document read decision asks the one read gate, Collection.readScope, and only listed consumers ask its rows form.
//
// The rule (@database-modules/documentation.md, "Permission Enforcement"): whether, and how far, a context may read a
// collection's documents is answered by `Collection.readScope` (@database-modules/database/collection/readScope.mjs),
// whose answer can be all, none or filter. A site that calls `CollectionDocumentsRead()` itself sees only yes/no, so the
// day the gate answers "filter" such a site would grant the whole collection. read-scope-sites.mjs finds the four forms
// (call, computed, literal, destructure) in the acorn AST of every module .mjs file.
//
// Owner: exactly two files of the module `database`, collection/permissions.mjs (the proxy, the gate's input) and
// collection/readScope.mjs (the gate). Hard-coded on purpose: a marker comment could be copied, and a module-wide
// exemption would cover the database module's own aid, hooks and helpers, which are consumers like any other.
// Not scanned: selftest*/ and browser-scenarios/ directories (tests compute expected verdicts from the proxy; no
// production code is loaded from there) and node_modules. There is no framework allow-list: the framework has no
// site. An application root may carry read-scope.allow.txt (application-allow-lists.mjs), entry `<module> <kind>`.
//
// Usage:
//   node @boilerplate/tooling/check-read-scope.mjs            # this project root
//   node @boilerplate/tooling/check-read-scope.mjs <root>...  # several roots
//   node @boilerplate/tooling/check-read-scope.mjs --sites    # every site as file:line, no verdict
//
// Exit codes: 0 clean, 1 a site (printed as `file:line <kind> (<detail>) in <module>`) or an application-list problem,
// 2 the tree could not be vetted (unparsable file, unreadable application list, no module).

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadParser } from "./import-specifiers.mjs";
import { parse } from "./check-service-factory-imposes.mjs";
import { findReadScopeSites } from "./read-scope-sites.mjs";
import { applyApplicationLists, exitIfUnreadable, moduleOwner, readApplicationLists } from "./application-allow-lists.mjs";

const SELF = fs.realpathSync(fileURLToPath(import.meta.url));
const SCAN = path.join(path.dirname(SELF), "../../@system-modules/namespace-scan/run/scan.mjs");
const GATE = "read-scope";
export const OWNER = { module: "database", files: new Set(["collection/permissions.mjs", "collection/readScope.mjs"]) };
// The consumers allowed to ask `readScope.rows` (all OR filter): each reads rows only through the relation-filtered
// primitives (query builder, Document.read, findById, collection/relation.mjs) and keeps its side channels on
// `readScope.all`. Hard-coded like OWNER; a new entry is a reviewed claim that the file filters every row it reads.
export const ROWS = new Map([
    [
        "database",
        new Set([
            "aid/include/read-helpers.mjs",
            "aid/include/readInventory.mjs",
            "aid/include/redactionClassifier.mjs",
            "hooks@servers/search.database.mjs",
            "include/documentWriteTarget.mjs",
        ]),
    ],
    ["vmfunctions", new Set(["ß.getVmContext.mjs", "isolation/pool-reads.mjs"])],
    ["database-document-view", new Set(["channel@workspace/Document.mjs"])],
    ["database-collection-view", new Set(["admin.channel/Collection.mjs"])],
    ["database-view", new Set(["admin.channel/Database.mjs", "hooks@servers/navigation.database.mjs"])],
    ["channelio", new Set(["ß.authorize.mjs"])],
    ["sheetjs", new Set(["include/read-export-document.mjs"])],
    ["timeline", new Set(["run@servers/getDataset.mjs"])],
]);

const rel = (file) => path.relative(process.cwd(), file).split(path.sep).join("/");
const TEST_DIRECTORY = (part) => part.startsWith("selftest") || part === "browser-scenarios";

export async function findViolations(parser, roots) {
    const { walkFiles, buildModuleMap } = await import(pathToFileURL(SCAN).href);
    const modules = buildModuleMap(roots);
    const sites = [];
    const failures = [];
    let files = 0;
    for (const [module, info] of [...modules].sort((a, b) => a[0].localeCompare(b[0]))) {
        const list = [];
        walkFiles(info.dir, list);
        for (const file of list.sort()) {
            const inModule = path.relative(info.dir, file).split(path.sep);
            if (inModule.slice(0, -1).some(TEST_DIRECTORY)) continue;
            if (module === OWNER.module && OWNER.files.has(inModule.join("/"))) continue;
            files++;
            let ast;
            try {
                ast = parse(parser, fs.readFileSync(file, "utf8"));
            } catch (error) {
                failures.push(rel(file) + ": " + error.message);
                continue;
            }
            const rowsAllowed = ROWS.get(module)?.has(inModule.join("/")) === true;
            for (const site of findReadScopeSites(parser, ast)) if (!(site.kind === "rows" && rowsAllowed)) sites.push({ ...site, module, rel: rel(file) });
        }
    }
    return { modules: modules.size, files, sites, failures, ownerOf: moduleOwner(modules) };
}

export const entryOf = (site) => site.module + " " + site.kind;

export function report(scan, applications = []) {
    const { modules, files, sites, failures } = scan;
    const out = [];
    const err = [];
    if (failures.length > 0 || modules === 0) {
        err.push(...failures.map((failure) => "could not vet " + failure));
        if (modules === 0) err.push("no module found under the given root(s)");
        err.push(GATE + ": the tree could not be vetted — this is not a pass");
        return { code: 2, out, err };
    }
    const app = applyApplicationLists(GATE, applications, sites, { keyOf: entryOf, ownerOf: scan.ownerOf });
    for (const site of app.unlisted) out.push(`${site.rel}:${site.line} ${site.kind} (${site.detail}) in ${site.module}`);
    out.push(...app.failures);
    const failed = out.length > 0;
    out.push(...app.info);
    if (!failed) {
        const listed = sites.length === 0 ? "no site" : sites.length + " site(s), every one on an application list";
        out.push(`${GATE} OK (${modules} modules, ${files} files, ${listed})`);
        return { code: 0, out, err };
    }
    out.push(`${GATE} FAILED (${app.unlisted.length} site(s) evaluate a read scope directly or ask readScope.rows outside its list)`);
    out.push("  ask the read gate instead: Collection.readScope.context|of|sid(purpose), or its yes/no form readScope.all.* (@database-modules/database/module.md)");
    return { code: 1, out, err };
}

// Same entry-point test as check-raw-driver-access.mjs: argv[1] keeps the typed path while the ESM main entry is a
// realpath, so an uplinked @boilerplate would otherwise skip the CLI body and pass silently.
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
    if (process.argv.includes("--sites")) {
        for (const failure of scan.failures) process.stderr.write("could not vet " + failure + "\n");
        for (const s of scan.sites) process.stdout.write(s.rel + ":" + s.line + " " + entryOf(s) + " (" + s.detail + ")\n");
        process.exit(scan.failures.length > 0 || scan.modules === 0 ? 2 : 0);
    }
    const application = readApplicationLists(GATE, roots);
    exitIfUnreadable(GATE, application.failures);
    const { code, out, err } = report(scan, application.lists);
    for (const line of err) process.stderr.write(line + "\n");
    for (const line of out) process.stdout.write(line + "\n");
    process.exit(code);
}
