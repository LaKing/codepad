#!/usr/bin/env node
// @DOC Boot-free check that the frontend "@/<module>/" imports of .vue and .mjs files form no cycle between modules.
//
// The Vue build root holds every module's vue directory under the module's name (@vue-modules/documentation.md),
// so "@/<module>/<file>" names the module it reaches; module names are unique (check-module-names.mjs). An edge is
// such an import from a file of another module, read from the AST (.vue: each <script> block). The backend's
// declared edges (this.ingress) are namespace-scan's (check-namespace-scan.mjs); a relative import cannot leave
// its module (check-relative-imports.mjs). Modules and the file walk are check-relative-imports.mjs's.
//
// Decision: a two-segment "@/<name>.mjs" is a file the builder generates at the build root (the *-components and
// *-compounds barrels, router-components.mjs), not a module, so it is no edge. That is what makes a barrel a
// registration: a lower module imports the barrel, higher modules contribute to it (ReviewDialog.vue and its
// review-components). The file-level loop through a barrel is runtime recursion, not a module dependency.
// An "@/<name>/…" naming no module of the tree (an application module seen from a framework view) is no edge.
//
// Usage:
//   node @boilerplate/tooling/check-vue-import-cycles.mjs [<root>]   # default: the working directory
//
// Exit codes: 0 no cycle, 1 a cycle (each printed with its modules and every edge's file:line), 2 the tree could
// not be vetted (unparsable file).

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadParser, importSpecifiers } from "./import-specifiers.mjs";
import { moduleOf, walk } from "./check-relative-imports.mjs";

const SUFFIXES = ["general", "loaders", "modules"];
const SELF = fs.realpathSync(fileURLToPath(import.meta.url));
const SCRIPT = /(<script\b[^>]*>)([\s\S]*?)<\/script>/g;

function isCollection(name) {
    return SUFFIXES.some((suffix) => name.endsWith("-" + suffix));
}

// [{ script, offset }]: the whole file, or each <script> block of a .vue file with its line offset.
function scriptsOf(file, text) {
    if (!file.endsWith(".vue")) return [{ script: text, offset: 0 }];
    return [...text.matchAll(SCRIPT)].map((match) => ({ script: match[2], offset: text.slice(0, match.index + match[1].length).split("\n").length - 1 }));
}

// { files, modules, edges: Map<from, Map<to, ["file:line", …]>>, failures }
export function frontendGraph(parser, root) {
    const files = [];
    const seen = new Set();
    const modules = new Set();
    for (const name of fs.readdirSync(root).sort()) {
        if (!isCollection(name)) continue;
        const dir = path.join(root, name);
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            if (entry.isDirectory() || entry.isSymbolicLink()) modules.add(entry.name);
        }
        walk(dir, files, seen, [".mjs", ".vue"]);
    }
    const edges = new Map();
    const failures = [];
    for (const file of files) {
        const rel = path.relative(root, file).split(path.sep).join("/");
        const owner = moduleOf(rel);
        if (owner === null) continue;
        const own = owner.split("/")[1];
        try {
            const text = fs.readFileSync(file, "utf8");
            for (const { script, offset } of scriptsOf(file, text)) {
                for (const { specifier, line } of importSpecifiers(parser, script)) {
                    const parts = specifier.split("/");
                    if (parts[0] !== "@" || parts.length < 3 || parts[1] === own || !modules.has(parts[1])) continue;
                    if (!edges.has(own)) edges.set(own, new Map());
                    const targets = edges.get(own);
                    if (!targets.has(parts[1])) targets.set(parts[1], []);
                    targets.get(parts[1]).push(rel + ":" + (line + offset));
                }
            }
        } catch (error) {
            failures.push(rel + ": " + error.message);
        }
    }
    return { files: files.length, modules: modules.size, edges, failures };
}

// Strongly connected components with more than one module (Tarjan), each sorted, in a stable order.
export function cycles(edges) {
    const index = new Map();
    const low = new Map();
    const stack = [];
    const onStack = new Set();
    const found = [];
    let next = 0;
    function connect(node) {
        index.set(node, next);
        low.set(node, next);
        next++;
        stack.push(node);
        onStack.add(node);
        for (const to of [...(edges.get(node)?.keys() ?? [])].sort()) {
            if (!index.has(to)) {
                connect(to);
                low.set(node, Math.min(low.get(node), low.get(to)));
            } else if (onStack.has(to)) low.set(node, Math.min(low.get(node), index.get(to)));
        }
        if (low.get(node) !== index.get(node)) return;
        const component = [];
        let member;
        do {
            member = stack.pop();
            onStack.delete(member);
            component.push(member);
        } while (member !== node);
        if (component.length > 1) found.push(component.sort());
    }
    for (const node of [...edges.keys()].sort()) if (!index.has(node)) connect(node);
    return found.sort((a, b) => a[0].localeCompare(b[0]));
}

export function report(parser, root) {
    const { files, modules, edges, failures } = frontendGraph(parser, root);
    if (failures.length > 0) {
        const err = failures.map((failure) => "could not parse " + failure);
        err.push("vue-import-cycles: the tree could not be vetted — this is not a pass");
        return { code: 2, out: [], err };
    }
    const found = cycles(edges);
    const count = [...edges.values()].reduce((sum, targets) => sum + targets.size, 0);
    if (found.length === 0) return { code: 0, out: ["vue-import-cycles OK (" + files + " files, " + modules + " modules, " + count + " edges)"], err: [] };
    const out = [];
    for (const component of found) {
        out.push("cycle: " + component.join(", "));
        for (const from of component) {
            for (const [to, sites] of [...edges.get(from)].sort()) if (component.includes(to)) out.push("  " + from + " -> " + to + ": " + sites.join(" "));
        }
    }
    out.push("vue-import-cycles FAILED (" + found.length + " cycle(s) among frontend @/<module>/ imports)");
    out.push("  a lower module must not import a higher one: register the higher one into a *-components barrel instead");
    return { code: 1, out, err: [] };
}

// Same entry-point test as check-module-names.mjs: argv[1] keeps the typed path while the ESM
// main entry is a realpath, so an uplinked @boilerplate would otherwise skip the CLI body.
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
    const root = path.resolve(process.argv.slice(2).find((arg) => !arg.startsWith("--")) ?? process.cwd());
    const { code, out, err } = report(parser, root);
    for (const line of err) process.stderr.write(line + "\n");
    for (const line of out) process.stdout.write(line + "\n");
    process.exit(code);
}
