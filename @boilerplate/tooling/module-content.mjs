#!/usr/bin/env node
// @DOC The content of a source tree as module test results see it: the checksum of the core, and for each module the checksum of its code and of its tests with its direct dependencies.
//
// Boot-free. module-results.mjs compares these values with a module's testresults.json; the rule and its limits are in
// @boilerplate/documentation/incremental-selftests.md. No checksum is transitive: a module names its direct dependencies
// and their code checksums are compared one by one.
//
// Usage: node @boilerplate/tooling/module-content.mjs [<root>]    prints { core, ambiguous: [<module name>], modules: { "<collection>/<module>": { code, tests, dependencies, testDependencies } } }
// Exit: 0 printed, 1 a file that cannot be read or parsed (a missing edge would keep a stale result valid).
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { extractFromAst } from "../../@system-modules/namespace-scan/include/astSites.mjs";
import { buildFactoryMap, buildModuleMap, COLLECTION_RE, isTestFile } from "../../@system-modules/namespace-scan/include/moduleTree.mjs";
import { loadParser } from "./import-specifiers.mjs";
import { IGNORED_ANY, isDotFile } from "./selftest-paths.mjs";

export const RESULTS_FILE = "testresults.json";
// Their code runs under every test, the selftest runner included, so it is one value and no dependency of a module.
const CORE_COLLECTIONS = ["@boilerplate-loaders", "@boilerplate-general"];
const PARSE = { ecmaVersion: "latest", sourceType: "module", allowReturnOutsideFunction: true, allowHashBang: true, locations: true };

const sha256 = (data) => createHash("sha256").update(data).digest("hex");
const isDoc = (name) => /\.md$/i.test(name);

// The generated files a module's directory holds (a build number, build output), from the anchored collection lines of the
// tree's .gitignore. A stage instance has them and a source tree does not, so without this rule their checksums differ.
function generatedFiles(root) {
    const file = path.join(root, ".gitignore");
    const lines = fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").map((l) => l.trim()) : [];
    const patterns = lines
        .filter((l) => /^\/[^/]+-modules\/./.test(l))
        .map((l) => new RegExp("^" + l.slice(1).replace(/\/$/, "").replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("*", "[^/]*") + "(/|$)"));
    return (rel) => patterns.some((p) => p.test(rel));
}

// Every file below `dir` as { own, full, hash }, in path order. A link counts as the bytes it leads to: a deploy copies them.
function filesBelow(dir, skip = () => false, own = "") {
    const out = [];
    for (const name of fs.readdirSync(path.join(dir, own)).sort()) {
        const rel = own ? own + "/" + name : name;
        if (IGNORED_ANY.has(name) || name === RESULTS_FILE || isDoc(name) || isDotFile([name]) || skip(rel)) continue;
        const full = path.join(dir, rel);
        if (fs.statSync(full).isDirectory()) out.push(...filesBelow(dir, skip, rel));
        else out.push({ own: rel, full, bytes: fs.readFileSync(full) });
    }
    return out;
}

const checksum = (files) => "sha256:" + sha256(files.map((f) => f.own + "\0" + sha256(f.bytes) + "\n").join(""));

function coreChecksum(root) {
    const parts = [];
    const boilerplate = path.join(root, "@boilerplate");
    for (const name of fs.readdirSync(boilerplate).sort()) {
        const full = path.join(boilerplate, name);
        if (name === "core") parts.push(...filesBelow(full).map((f) => ({ ...f, own: "core/" + f.own })));
        else if (fs.statSync(full).isFile() && (name.endsWith(".mjs") || name === "node-version")) parts.push({ own: name, bytes: fs.readFileSync(full) });
    }
    for (const collection of CORE_COLLECTIONS) {
        const dir = path.join(root, collection);
        if (!fs.existsSync(dir)) continue;
        parts.push(
            ...filesBelow(dir)
                .filter((f) => !isTestFile(f.own.split("/").slice(1).join("/")))
                .map((f) => ({ ...f, own: collection + "/" + f.own })),
        );
    }
    return checksum(parts);
}

// What a file reaches in another module: ingress in each form, a literal getModuleContext and a service factory.
function targets(file, parser, factories, names) {
    const sites = extractFromAst(parser.parse(file.bytes.toString("utf8"), PARSE), names);
    return [...sites.ingress, ...sites.kernel].map((s) => s.target).concat(sites.factories.map((s) => factories.get(s.factory)));
}

// The names that more than one collection has. buildModuleMap keeps one module of each name, so its answer hides the other one.
function sharedNames(root) {
    const directories = (dir) => fs.readdirSync(dir).filter((name) => fs.statSync(path.join(dir, name), { throwIfNoEntry: false })?.isDirectory());
    const collections = directories(root).filter((name) => COLLECTION_RE.test(name));
    const names = collections.flatMap((collection) => directories(path.join(root, collection)));
    return [...new Set(names.filter((name, i) => names.indexOf(name) !== i))].sort();
}

export function moduleContent(root, parser = loadParser()) {
    const modules = buildModuleMap([root]);
    const factories = buildFactoryMap(modules);
    const names = new Set(factories.keys());
    const generated = generatedFiles(root);
    const keyOf = (name) => modules.get(name).collection + "/" + name;
    const out = {};
    for (const [name, { dir }] of [...modules].sort(([a], [b]) => (keyOf(a) < keyOf(b) ? -1 : 1))) {
        const files = filesBelow(dir, (own) => generated(keyOf(name) + "/" + own));
        const reached = { code: new Set(), tests: new Set() };
        for (const file of files.filter((f) => f.own.endsWith(".mjs"))) {
            const side = isTestFile(file.own) ? reached.tests : reached.code;
            try {
                for (const target of targets(file, parser, factories, names))
                    if (target && target !== name && modules.has(target) && !CORE_COLLECTIONS.includes(modules.get(target).collection)) side.add(keyOf(target));
            } catch (e) {
                throw new Error(keyOf(name) + "/" + file.own + ": " + e.message, { cause: e });
            }
        }
        out[keyOf(name)] = {
            code: checksum(files.filter((f) => !isTestFile(f.own))),
            tests: checksum(files.filter((f) => isTestFile(f.own))),
            dependencies: [...reached.code].sort(),
            testDependencies: [...reached.tests].filter((m) => !reached.code.has(m)).sort(),
        };
    }
    return { core: coreChecksum(root), ambiguous: sharedNames(root), modules: out };
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
    const parser = loadParser();
    if (parser === null) {
        const child = spawnSync(process.execPath, ["--expose-internals", ...process.execArgv, ...process.argv.slice(1)], { stdio: "inherit" });
        process.exit(child.status ?? 1);
    }
    try {
        console.log(JSON.stringify(moduleContent(path.resolve(process.argv[2] ?? "."), parser), null, 1));
    } catch (e) {
        console.error("module-content: " + e.message);
        process.exit(1);
    }
}
