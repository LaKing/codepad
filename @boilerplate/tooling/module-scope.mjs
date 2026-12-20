#!/usr/bin/env node
// @DOC Prints what a caller that plans drives per module needs of a source tree, as one JSON object: the hooks and their signatures, the direct dependencies of each module, and the identity of its content.
//
// Boot-free. devpanel runs it in a candidate tree as its pool's hook reader (`modulePool.hookReader`). Each list comes from the
// tool that owns the rule: check-hook-declarations.mjs reads the hooks, module-content.mjs the dependencies, module-results.mjs
// the identity that a stored test result of the same content carries as `content`.
//
// Usage: node @boilerplate/tooling/module-scope.mjs [<root>]
//   declarations  [{ module, hook, signature }]    a module that calls the hook, and what it passes (the keys, not the values)
//   subscribers   [{ module, hook, parameters }]   a module with a handler of the hook, and the parameters that it takes
//   dependencies  [{ module, dependsOn }]          one entry for each direct dependency, the ones that only tests reach included
//   contents      [{ module, identity }]
// Exit: 0 printed, 1 a file that cannot be read or parsed: a missing entry would read as "no subscriber" or "no dependency".
import { spawnSync } from "node:child_process";
import path from "node:path";
import { scanTree } from "./check-hook-declarations.mjs";
import { loadParser } from "./import-specifiers.mjs";
import { moduleContent } from "./module-content.mjs";
import { contentIdentity } from "./module-results.mjs";

// One entry for each module and hook, in a fixed order: the caller compares the lists of two trees.
function perHook(found, field, text) {
    const sites = new Map();
    for (const { name, rel, ...site } of found) {
        const key = rel.split("/").slice(0, 2).join("/") + "\n" + name;
        if (!sites.has(key)) sites.set(key, new Set());
        sites.get(key).add(text(site));
    }
    return [...sites]
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([key, texts]) => ({ module: key.split("\n")[0], hook: key.split("\n")[1], [field]: [...texts].sort().join(" | ") }));
}

const parser = loadParser();
if (parser === null) {
    const child = spawnSync(process.execPath, ["--expose-internals", ...process.execArgv, ...process.argv.slice(1)], { stdio: "inherit" });
    process.exit(child.status ?? 1);
}
try {
    // The scan names files relative to the working directory.
    process.chdir(path.resolve(process.argv[2] ?? "."));
    const hooks = await scanTree(parser, [process.cwd()]);
    if (hooks.failures.length || !hooks.modules) throw new Error(hooks.failures.join("; ") || "no module found");
    const content = moduleContent(process.cwd(), parser);
    const modules = Object.entries(content.modules);
    const answer = {
        declarations: perHook(
            hooks.references.filter((r) => r.kind === "call"),
            "signature",
            (r) => r.passed ?? "",
        ),
        subscribers: perHook(hooks.handlers, "parameters", (h) => h.parameters),
        dependencies: modules.flatMap(([module, m]) => [...m.dependencies, ...m.testDependencies].map((dependsOn) => ({ module, dependsOn }))),
        contents: modules.map(([module]) => ({ module, identity: contentIdentity(content, module) })),
    };
    process.stdout.write(JSON.stringify(answer) + "\n");
} catch (e) {
    console.error("module-scope: " + e.message);
    process.exitCode = 1;
}
