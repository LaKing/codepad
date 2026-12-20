#!/usr/bin/env node
// @DOC Boot-free check that every module a module reaches with ingress is also reached during boot: in module*.mjs or in a run registered as a boot step.
// @gate-scope tree: the rule concerns the whole composition, so offline-gates.mjs --framework runs this on the root, application included.
//
// The unit is the pair <module> -> <target>. One ingress that runs during boot declares the pair; a later
// this.ingress(ß.module.X) of a declared pair is allowed, because it adds no dependency. A pair that only a channel,
// hook, rpc, aid, run or include names appears when a user first reaches that code: until then the dependency is
// missing from the recorded relations, and the call throws, because core/module-manager.mjs seals the relations at the
// end of the boot.
//
// During boot means, read statically:
//   - module.mjs, module@<suffix>.mjs: the file body and the body of its default export, after an await as well
//     (the loader awaits it). A function nested in it runs later and declares nothing.
//   - this.bootstep(n).register(step): a step written inline, and a this.run.<name> inside the registration, whose
//     run*/<name>.mjs default export is then read like a module.mjs.
// A boot step declares unconditionally: its ingress inside an if, a ?:, the right side of && || ??, a switch or a catch,
// or after an earlier return, declares nothing, because a step that finds no work returns early and never reaches it.
// Decision: the body of a module*.mjs may branch. It branches on the composition, the thread or the configuration, which
// hold for the life of the thread; a step branches on data.
// An include/ called from either is not followed: declare the target in the module*.mjs.
//
// Judged twice: over the whole tree, and per thread and run mode over the files that load there (thread-files.mjs). Each
// thread holds relations of its own, so an ingress in module@servers.mjs declares nothing for a run that the worker calls.
// A test declares nothing for its module, and its dependencies are no dependencies of the module. A selftest writes
// this.ingress.ontest.declared or .extra; which of the two is judged here too (ingress-test-forms.mjs).
// A non-literal target names no module; check-namespace-scan.mjs reports it as unvetted.
//
// Usage:
//   node @boilerplate/tooling/check-ingress-at-boot.mjs            # this project root
//   node @boilerplate/tooling/check-ingress-at-boot.mjs <root>...  # every ß.REPOSITORIES entry
//
// Exit codes: 0 clean, 1 an undeclared pair, 2 the tree could not be vetted (unparsable file, no module found).
// There is no allow-list: the tree was clean when the check was added.

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadParser } from "./import-specifiers.mjs";
import { parse } from "./check-service-factory-imposes.mjs";
import { describe, wrongForms } from "./ingress-test-forms.mjs";
import { filesOfThread, relativeImports, threadViews } from "./thread-files.mjs";

const SELF = fs.realpathSync(fileURLToPath(import.meta.url));
const SCAN = path.join(path.dirname(SELF), "../../@system-modules/namespace-scan");
const ENTRY = /^module(@[^/]+)?\.mjs$/;
const RUN = /^run(?:@[^/]+)?\/([^/@.]+)(?:@[^/]+)?\.mjs$/;

const isFunction = (node) => /^(FunctionDeclaration|FunctionExpression|ArrowFunctionExpression)$/.test(node.type);
const isMethod = (callee, name) => callee?.type === "MemberExpression" && !callee.computed && callee.property.name === name;
const isBootstepRegister = (node) =>
    node.type === "CallExpression" && isMethod(node.callee, "register") && node.callee.object.type === "CallExpression" && isMethod(node.callee.object.callee, "bootstep");

// The body of the file or of its default export, or an inline boot step in either: every function around the node must be one of them.
function runsAtBoot(ancestors) {
    return ancestors.every((node, i) => {
        if (i === ancestors.length - 1 || !isFunction(node)) return true;
        const parent = ancestors[i - 1];
        return parent?.type === "ExportDefaultDeclaration" || (isBootstepRegister(parent) && parent.arguments.includes(node));
    });
}

// The branch a node is in runs only sometimes: [parent type, the child keys that are conditional].
const BRANCHES = {
    IfStatement: ["consequent", "alternate"],
    ConditionalExpression: ["consequent", "alternate"],
    LogicalExpression: ["right"],
    SwitchStatement: ["cases"],
    TryStatement: ["handler"],
};

// Judged inside the boot step only: the whole file of a registered run, or the inline step of a module*.mjs.
function isConditional(ancestors, returns, entry) {
    const node = ancestors.at(-1);
    const step = entry ? ancestors.findLastIndex(isBootstepRegister) : 0;
    return step >= 0 && ancestors.some((parent, i) => {
        if (i < step) return false;
        if (isFunction(parent) && returns.some((r) => r.owner === parent && r.start < node.start)) return true;
        return (BRANCHES[parent.type] ?? []).some((key) => [parent[key]].flat().includes(ancestors[i + 1]));
    });
}

// One file's ingress sites (with whether the site runs when the file's default export does) and the runs it registers as boot steps.
function readFile(parser, ingressSite, source, entry) {
    const sites = [];
    const returns = [];
    const bootRuns = new Set();
    parser.walk.fullAncestor(parse(parser, source), (node, _state, ancestors) => {
        const site = ingressSite(node);
        if (site?.target) sites.push({ target: site.target, form: site.form, line: node.loc.start.line, ancestors: [...ancestors] });
        if (node.type === "ReturnStatement") returns.push({ owner: ancestors.findLast(isFunction), start: node.end });
        if (node.type === "MemberExpression" && !node.computed && isMethod(node.object, "run") && ancestors.some(isBootstepRegister)) bootRuns.add(node.property.name);
    });
    return { sites: sites.map(({ ancestors, ...site }) => ({ ...site, boot: runsAtBoot(ancestors) && !isConditional(ancestors, returns, entry) })), bootRuns };
}

// One set of files that load together. → used: Map<"module -> target", sites>; declared: the pairs that one of these files
// reaches during boot; missing: the used pairs that are not declared.
function relations(files) {
    const bootRuns = new Set(files.filter((file) => ENTRY.test(file.own)).flatMap((file) => [...file.bootRuns].map((run) => file.module + "/" + run)));
    const declared = new Set();
    const used = new Map();
    for (const { module, own, at, sites } of files) {
        const bootFile = ENTRY.test(own) || bootRuns.has(module + "/" + RUN.exec(own)?.[1]);
        for (const { target, line, boot } of sites) {
            if (target === module) continue;
            const pair = module + " -> " + target;
            if (!used.has(pair)) used.set(pair, []);
            used.get(pair).push(at + ":" + line);
            if (bootFile && boot) declared.add(pair);
        }
    }
    return { used, declared, missing: new Map([...used].filter(([pair]) => !declared.has(pair))) };
}

export async function findViolations(parser, roots) {
    const { walkFiles, buildModuleMap, isTestFile } = await import(pathToFileURL(path.join(SCAN, "include/moduleTree.mjs")).href);
    const { ingressSite } = await import(pathToFileURL(path.join(SCAN, "include/astSites.mjs")).href);
    const modules = buildModuleMap(roots);
    const files = new Map();
    const failures = [];
    for (const [module, { collection, dir }] of [...modules].sort((a, b) => a[0].localeCompare(b[0]))) {
        const list = [];
        walkFiles(dir, list);
        for (const file of list.sort()) {
            const own = path.relative(dir, file).split(path.sep).join("/");
            const at = path.relative(process.cwd(), file).split(path.sep).join("/");
            try {
                const source = fs.readFileSync(file, "utf8");
                // A test that does not name ingress has no site; namespace-scan is the gate that parses every file.
                const read = isTestFile(own) && !source.includes("ingress") ? { sites: [], bootRuns: new Set() } : readFile(parser, ingressSite, source, ENTRY.test(own));
                files.set(fs.realpathSync(file), { module, collection, directory: path.basename(dir), own, at, imports: relativeImports(parser, file, source), ...read });
            } catch (error) {
                failures.push(at + ": " + error.message);
            }
        }
    }
    const moduleFiles = new Map([...files].filter(([, { own }]) => !isTestFile(own)));
    const whole = relations([...moduleFiles.values()]);
    const violations = [...whole.missing].map(([pair, at]) => ({ pair, at, threads: [] }));
    const onThread = new Map();
    const views = await threadViews(roots);
    const declaredOn = new Map();
    for (const view of views) {
        const loaded = filesOfThread(moduleFiles, view);
        const { declared, missing } = relations([...moduleFiles].filter(([real]) => loaded.has(real)).map(([, file]) => file));
        declaredOn.set(view, declared);
        for (const [pair, at] of missing) {
            if (whole.missing.has(pair)) continue;
            if (!onThread.has(pair)) onThread.set(pair, { pair, at: new Set(), threads: new Set() });
            at.forEach((site) => onThread.get(pair).at.add(site));
            onThread.get(pair).threads.add(view.name);
        }
    }
    violations.push(...[...onThread.values()].map((violation) => ({ pair: violation.pair, at: [...violation.at], threads: [...violation.threads] })));
    return { modules: modules.size, pairs: whole.used.size, threads: views.length, violations, forms: wrongForms(files, declaredOn, new Set(whole.used.keys())), failures };
}

export function report({ modules, pairs, threads, violations, forms, failures }) {
    const out = [];
    const err = [];
    if (failures.length > 0 || modules === 0) {
        err.push(...failures.map((failure) => "could not parse " + failure));
        if (modules === 0) err.push("no module found under the given root(s)");
        err.push("ingress-at-boot: the tree could not be vetted — this is not a pass");
        return { code: 2, out, err };
    }
    if (violations.length + forms.length === 0) {
        out.push("ingress-at-boot OK (" + modules + " modules, " + pairs + " module pairs, every one declared during boot on each of " + threads + " thread views)");
        return { code: 0, out, err };
    }
    for (const { pair, at, threads: on } of violations)
        out.push(at[0] + " " + pair + " is not reached during boot" + (on.length > 0 ? " on thread " + on.join(", ") : "") + (at.length > 1 ? " (also " + at.slice(1).join(", ") + ")" : ""));
    out.push(...forms.map(describe));
    out.push("ingress-at-boot FAILED (" + violations.length + " of " + pairs + " module pairs, " + forms.length + " calls with the wrong form)");
    if (violations.length > 0) out.push("  declare the dependency in module.mjs, or in a module@<suffix>.mjs that loads wherever it is used: this.impose(this.ingress(ß.module.<target>));");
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
    const { code, out, err } = report(await findViolations(parser, args.length > 0 ? args.map((arg) => path.resolve(arg)) : [process.cwd()]));
    for (const line of err) process.stderr.write(line + "\n");
    for (const line of out) process.stdout.write(line + "\n");
    process.exit(code);
}
