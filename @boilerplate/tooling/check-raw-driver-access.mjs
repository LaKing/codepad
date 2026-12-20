#!/usr/bin/env node
// @DOC Boot-free check that raw ß.db and MongoDB driver access stays in allow-listed modules and restricted namespaces are named only by their owners, against a shrink-only allow-list.
//
// Site kinds (raw-driver-sites.mjs, from the AST of every module .mjs file): "ß.db" (any reference, aliases and
// multiline calls included), "driver" (a mongodb / connect-mongo import) and "namespace" (a restricted namespace in
// a namespace position; a bare "drafts" elsewhere is data). The db module (owner of ß.db.mjs) owns ß.db and the
// driver, the module whose definition carries flags.restricted owns that namespace; everything else needs an entry
// "<module> <scope> <kind>", scope "test" under selftest*/ or browser-scenarios/, else "code", so an approved test
// caller never covers its module's production code. document-drafts' production code must not touch ß.db at all.
// Blind by construction to computed names, reflection, a handle handed over by an allowed module, .vue files and
// anything outside this tree: accident-grade, as every ß.db gate is (db/module.md "Threat model", probe P5).
//
// Composition-aware staleness: when a collection framework-collections.txt names is in no root (an application
// composed without Fox), an entry whose module the scan does not hold is not judged stale, only listed; sites,
// the census and CEILING are judged as always. With every framework collection present, or none (a fixture tree),
// every entry is judged.
//
// Usage:
//   node @boilerplate/tooling/check-raw-driver-access.mjs            # this project root
//   node @boilerplate/tooling/check-raw-driver-access.mjs <root>...  # every ß.REPOSITORIES entry
//   node @boilerplate/tooling/check-raw-driver-access.mjs --list     # every current entry in allow-list form
//   node @boilerplate/tooling/check-raw-driver-access.mjs --sites    # every site, file:line, allowed or not
//
// An application's own known sites: <gate>.allow.txt at a scanned root (application-allow-lists.mjs).
//
// Exit codes: 0 clean, 1 a site outside the allow-list, an entry outside the census, a stale entry or a
// count off CEILING, 2 the tree could not be vetted (unparsable file, undeterminable restricted definition, no module).

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadParser } from "./import-specifiers.mjs";
import { censusDigest, readAllowList } from "./check-relative-imports.mjs";
import { parse } from "./check-service-factory-imposes.mjs";
import { findRestricted, findSites } from "./raw-driver-sites.mjs";
import { applyApplicationLists, exitIfUnreadable, moduleOwner, readApplicationLists } from "./application-allow-lists.mjs";
import { readFrameworkCollections } from "./module-dirs-allow.mjs";

const SELF = fs.realpathSync(fileURLToPath(import.meta.url));
const ALLOW_FILE = path.join(path.dirname(SELF), "check-raw-driver-access.allow.txt");
const SCAN = path.join(path.dirname(SELF), "../../@system-modules/namespace-scan/run/scan.mjs");

// The ratchet, as in check-relative-imports.mjs. CEILING: the allow-list holds exactly this many entries; a
// fix removes its entry and lowers CEILING. CENSUS: the first 12 hex digits of the SHA-256 of every entry of
// the census frozen on 2026-11-12, so an exception cannot be swapped for a new one at equal count. Neither
// is ever extended; a fix removes its digest too.
export const CEILING = 78;
const CENSUS = [
    "25c873665aac",
    "0ae0dc56f866",
    "e311e6aced4b",
    "6a947f4c0a8d",
    "f071a6c4788b",
    "01a4b5c6339d",
    "7d7c29e00bc4",
    "bce27542c688",
    "4cd4a0bada02",
    "f44b2f93d698",
    "0e0d07034982",
    "415aae3d2804",
    "fadd09e05721",
    "1fc957176ce4",
    "1b82f314de01",
    "76f04e84c192",
    "eaca8f58fa66",
    "889b03cc081c",
    "13601bc71678",
    "d4e5c39c4319",
    "b8bd35dac85f",
    "c9fb476661e3",
    "fc1bf6c36896",
    "a308c98e2313",
    "36f30cd2d380",
    "acb4859a976e",
    "09873fa99373",
    "d5abfc8cdf78",
    "75b355563b16",
    "243208620a3c",
    "8295f47d544a",
    "d0ec6da45d39",
    "e9d700079d63",
    "d07c51485086",
    "68f8fd6e61a1",
    "279d2d307f6a",
    "9e1f5c887d2d",
    "571c82ef496d",
    "6778d6ae1ced",
    "3473bedf6638",
    "c900a39a29d9",
    "f2f1018dbb15",
    "d96dd125da4c",
    "c44366162cb5",
    "827d6568ac44",
    "0f6b16b61ebf",
    "00bfee10823e",
    "dca8f711512f",
    "bbc7a56f8847",
    "ac40656e3343",
    "7ceb666dda44",
    "79b6794a9bdc",
    "d971fc29bd60",
    "b58088a8c0e0",
    "e2f07f4c9766",
    "e18c49321adf",
    "08e1e1a20d84",
    "c741d4d7a6fb",
    "2295cabe447c",
    "d3b2d95bb07e",
    "2ed9e1418bca",
    "1babb6596e04",
    "b9dad4102b4b",
    "e60b90323ee8",
    "2bb4abf81b82",
    "c08ae6152cc9",
    "6d97a0c732fb",
    "91b994293f83",
    "5b7376e4995e",
    "506f1a3632ff",
    "98862cc04610",
    "1b34af2b7b5a",
    "9d71694bf17e",
    "9c3b2a410ea2",
    "d51e65ea377d",
    "24d09039b660",
    "6c0aaeab1947",
    "26430ec7606e",
];

const rel = (file) => path.relative(process.cwd(), file).split(path.sep).join("/");
const TEST_DIRECTORY = (part) => part.startsWith("selftest") || part === "browser-scenarios";
const scopeOf = (dir, file) => (path.relative(dir, path.dirname(file)).split(path.sep).some(TEST_DIRECTORY) ? "test" : "code");

export async function findViolations(parser, roots) {
    const { walkFiles, buildModuleMap, buildFactoryMap } = await import(pathToFileURL(SCAN).href);
    const modules = buildModuleMap(roots);
    const dbOwner = buildFactoryMap(modules).get("db");
    const { owners, restricted, failures } = findRestricted(parser, modules, rel);
    const sites = [];
    let files = 0;
    for (const [module, info] of [...modules].sort((a, b) => a[0].localeCompare(b[0]))) {
        const list = [];
        walkFiles(info.dir, list);
        for (const file of list.sort()) {
            files++;
            let ast;
            try {
                ast = parse(parser, fs.readFileSync(file, "utf8"));
            } catch (error) {
                failures.push(rel(file) + ": " + error.message);
                continue;
            }
            for (const site of findSites(parser, ast, restricted)) {
                if (site.kind !== "namespace" && module === dbOwner) continue;
                if (site.kind === "namespace" && site.namespaces.every((name) => owners.get(name) === module)) continue;
                sites.push({ ...site, module, scope: scopeOf(info.dir, file), rel: rel(file) });
            }
        }
    }
    // The framework collections no root holds (Fox in an application composed without it): their modules' entries
    // cannot be judged stale here. Only a partial framework composition excuses anything: the framework checkout holds
    // every collection, and a tree holding none (a fixture, an application root alone) is judged against the whole list.
    let uncomposed = [];
    try {
        const framework = [...readFrameworkCollections().keys()];
        const absent = framework.filter((name) => !roots.some((root) => fs.existsSync(path.join(root, name)))).sort();
        if (absent.length < framework.length) uncomposed = absent;
    } catch (error) {
        failures.push("framework-collections.txt: " + error.message);
    }
    return { modules: modules.size, composed: new Set(modules.keys()), uncomposed, files, restricted: [...owners.keys()].sort(), sites, failures, ownerOf: moduleOwner(modules) };
}

export const entryOf = (site) => site.module + " " + site.scope + " " + site.kind;

export function report(scan, allowEntries, applications = []) {
    const { modules, files, restricted, sites, failures } = scan;
    const out = [];
    const err = [];
    if (failures.length > 0 || modules === 0) {
        err.push(...failures.map((failure) => "could not vet " + failure));
        if (modules === 0) err.push("no module found under the given root(s)");
        err.push("raw-driver-access: the tree could not be vetted — this is not a pass");
        return { code: 2, out, err };
    }

    const entries = new Set(sites.map(entryOf));
    const allowed = new Set(allowEntries);
    const rest = sites.filter((site) => !allowed.has(entryOf(site)));
    const app = applyApplicationLists("raw-driver-access", applications, rest, { keyOf: entryOf, ownerOf: scan.ownerOf });
    const unlisted = app.unlisted;
    // Composition-aware: while a framework collection is not composed, an entry whose module is absent from the scan
    // may belong to it and is not judged here (listed as info); with every framework collection present, as in the
    // framework checkout, an absent module's entry is stale like any other.
    const uncomposed = scan.uncomposed ?? [];
    const judged = (entry) => uncomposed.length === 0 || scan.composed === undefined || scan.composed.has(entry.split(" ")[0]);
    const unjudged = [...allowed].filter((entry) => !judged(entry));
    const stale = [...allowed].filter((entry) => judged(entry) && !entries.has(entry));
    const census = new Map();
    for (const digest of CENSUS) census.set(digest, (census.get(digest) ?? 0) + 1);
    const added = allowEntries.filter((entry) => {
        const left = census.get(censusDigest(entry)) ?? 0;
        census.set(censusDigest(entry), left - 1);
        return left <= 0;
    });

    for (const site of unlisted) out.push(`${site.rel}:${site.line} ${site.kind} (${site.detail}) in ${site.module}, ${site.scope} scope`);
    for (const entry of added)
        out.push("allow-list entry outside the frozen census (the list may only shrink; go through ß.database()/ß.basedata() or the owning module instead): " + entry);
    for (const entry of stale) out.push("stale allow-list entry (no such site any more; remove it and its CENSUS digest, and lower CEILING): " + entry);
    if (allowEntries.length > CEILING) out.push("allow-list grew: " + allowEntries.length + " entries over CEILING " + CEILING + " — it may only shrink");
    if (allowEntries.length < CEILING && stale.length === 0) out.push("allow-list shrank to " + allowEntries.length + ": lower CEILING in " + path.basename(SELF) + " to match");
    out.push(...app.failures);

    const summary = `${modules} modules, ${files} files, restricted ${restricted.join(", ") || "none"}; ${sites.length} sites in ${entries.size} allow-listed entries of CEILING ${CEILING}`;
    const failed = out.length > 0;
    out.push(...app.info);
    if (unjudged.length > 0)
        out.push("not judged for staleness, their module is outside this composition (uncomposed: " + uncomposed.join(", ") + "): " + unjudged.join("; "));
    if (!failed) {
        out.push("raw-driver-access OK (" + summary + ")");
        return { code: 0, out, err };
    }
    out.push("raw-driver-access FAILED (" + unlisted.length + " site(s) unlisted, " + added.length + " entr(ies) outside the census, " + stale.length + " stale)");
    out.push("  raw ß.db and the MongoDB driver belong to the database layer; a restricted namespace is named only by the module that defines it");
    return { code: 1, out, err };
}

// Same entry-point test as check-module-names.mjs: argv[1] keeps the typed path while the ESM main entry is a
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
    if (process.argv.includes("--list") || process.argv.includes("--sites")) {
        for (const failure of scan.failures) process.stderr.write("could not vet " + failure + "\n");
        const lines = process.argv.includes("--sites")
            ? scan.sites.map((s) => s.rel + ":" + s.line + " " + entryOf(s) + " (" + s.detail + ")")
            : [...new Set(scan.sites.map(entryOf))];
        for (const line of lines) process.stdout.write(line + "\n");
        process.exit(scan.failures.length > 0 || scan.modules === 0 ? 2 : 0);
    }
    const application = readApplicationLists("raw-driver-access", roots);
    exitIfUnreadable("raw-driver-access", application.failures);
    const { code, out, err } = report(scan, readAllowList(ALLOW_FILE), application.lists);
    for (const line of err) process.stderr.write(line + "\n");
    for (const line of out) process.stdout.write(line + "\n");
    process.exit(code);
}
