// @DOC Boot-free thread registry discovery: reads the threads.mjs files without running them and names what it cannot read (shared by selftest-inventory.mjs).
import fs from "node:fs";
import path from "node:path";
import { resolveDependencies } from "../core/thread-discovery.mjs";
import { inventory as moduleInventory } from "./check-module-names.mjs";
import { moduleLoaded } from "./reload-targeting.mjs";

const memberOf = (node, property) => (node?.type === "MemberExpression" && !node.computed && node.property.name === property ? node.object : null);
const isNodeEnv = (node) => memberOf(memberOf(node, "NODE_ENV"), "env")?.name === "process";

// Evaluates a literal AST expression without executing any module code. `scope` gives the two run-time values the shipped
// threads.mjs files use: `this.module` (scope.module) and `process.env.NODE_ENV` (scope.mode). Any other expression is
// undefined and is reported to `scope.unresolved(at, what)` with its property path `at`, so a caller can tell a part
// it could not read from a part that is absent. No part is dropped without that report.
const UNREAD = " that cannot be read without running it";
export function literalValue(node, scope = {}, at = []) {
    if (!node) return undefined;
    const child = (n, ...keys) => literalValue(n, scope, [...at, ...keys]);
    // An operand that cannot be read is reported once, as the whole expression.
    const operand = (n) => {
        let known = true;
        const value = literalValue(n, { ...scope, unresolved: () => (known = false) }, at);
        return known ? value : undefined;
    };
    if (node.type === "Literal") return node.value;
    if (node.type === "Identifier" && node.name === "undefined") return undefined;
    if (node.type === "TemplateLiteral" && node.expressions.length === 0) return node.quasis.map((q) => q.value.cooked ?? "").join("");
    if (node.type === "UnaryExpression" && node.operator === "!" && node.argument.type === "Literal") return !node.argument.value;
    if (node.type === "UnaryExpression" && node.operator === "-" && node.argument.type === "Literal" && typeof node.argument.value === "number") return -node.argument.value;
    if (node.type === "ArrayExpression") return node.elements.map((el, i) => child(el, String(i)));
    if (scope.module !== undefined && memberOf(node, "module")?.type === "ThisExpression") return scope.module;
    if (scope.mode !== undefined && isNodeEnv(node)) return scope.mode;
    if (node.type === "BinaryExpression" && (node.operator === "===" || node.operator === "!==")) {
        const [left, right] = [operand(node.left), operand(node.right)];
        if (left !== undefined && right !== undefined) return (left === right) === (node.operator === "===");
    }
    if (node.type === "ConditionalExpression") {
        const test = operand(node.test);
        if (test !== undefined) return child(test ? node.consequent : node.alternate);
    }
    if (node.type === "ObjectExpression") {
        const out = {};
        for (const prop of node.properties) {
            if (prop.type !== "Property" || prop.kind !== "init") {
                scope.unresolved?.(at, prop.type + UNREAD);
                continue;
            }
            const key = prop.computed ? operand(prop.key) : String(prop.key.name ?? prop.key.value);
            // JavaScript takes any other computed value as its text, so a thread can get the name "undefined".
            if (typeof key !== "string") scope.unresolved?.(at, "computed name that does not resolve to a string");
            // In a literal it sets the prototype; a computed one is an own key that the assignment below would not make.
            else if (key === "__proto__") scope.unresolved?.(at, "__proto__ key");
            else out[key] = child(prop.value, key);
        }
        return out;
    }
    scope.unresolved?.(at, node.type + UNREAD);
    return undefined;
}

export const FUNCTIONS = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);

// What the default export of a threads.mjs answers with: `{ answer, arrow }`, or `{ refused }` when the file has another
// shape. The master imports the file and calls the export as a function. Anything beside one function with one return can
// fail or change the answer, and so can a parameter or function name that hides `process`: only a run can tell.
function declaredThreads(ast) {
    const other = ast.body.find((stmt) => stmt.type !== "ExportDefaultDeclaration");
    if (other) return { refused: "the file holds a " + other.type + " beside the default export" };
    const decl = ast.body[0]?.declaration;
    const refused = "the default export is not a function that only returns an object";
    if (!FUNCTIONS.has(decl?.type) || decl.generator) return { refused };
    if (decl.id?.name === "process" || decl.params.some((param) => param.type !== "Identifier" || param.name === "process")) return { refused };
    const arrow = decl.type === "ArrowFunctionExpression";
    if (decl.body.type !== "BlockStatement") return { answer: decl.body, arrow };
    const [last] = decl.body.body;
    return last?.type === "ReturnStatement" && last.argument ? { answer: last.argument, arrow } : { refused };
}

const isPlainObject = (value) => value !== null && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype;
const LIFECYCLES = [undefined, "service", "essential", "task", "manual"]; // core/thread-supervisor.mjs

// Why this is no thread definition that core/init-threads.mjs and the loaders are known to process, or null.
function refusedDefinition(def) {
    if (!isPlainObject(def)) return " is not an object";
    if (!LIFECYCLES.includes(def.lifecycle)) return " has the unknown lifecycle " + JSON.stringify(def.lifecycle);
    if (def.roles === undefined) return null;
    if (!isPlainObject(def.roles)) return ": roles is not an object";
    const role = Object.keys(def.roles).find((name) => !isPlainObject(def.roles[name]));
    return role === undefined ? null : ": role " + role + " is not an object";
}

// What a registry does not state. A registry file (--registry) comes without `failures`, so it is judged here by the rules
// that discoverThreadRegistry applies while it reads the declarations.
export function registryFailures({ dev, threads, failures }) {
    if (failures !== undefined) return failures;
    const refused = Object.entries(threads ?? {}).map(([name, def]) => [name, refusedDefinition(def)]);
    const unsupported = refused.filter(([, why]) => why).map(([name, why]) => "unsupported thread registry: thread " + name + why);
    return typeof dev === "boolean" ? unsupported : ["the thread registry does not state its run mode (dev)", ...unsupported];
}

// What a path names, links resolved. A link to nowhere or to itself names nothing, as in module-manager.mjs classifyEntry.
export function isDirectory(file) {
    try {
        return fs.statSync(file).isDirectory();
    } catch {
        return false;
    }
}

// The links that stop the boot: the master takes every link of a -modules or -loaders collection as a module directory,
// after its run mode gate and whatever thread the collection is for (core/thread-discovery.mjs).
export function brokenModuleLinks({ root, dev, readdir = fs.readdirSync }) {
    const broken = [];
    const list = (directory, options) => {
        try {
            return readdir(directory, options);
        } catch {
            return []; // check-module-names.mjs inventory names an unreadable root or collection
        }
    };
    for (const collection of list(root).filter((name) => /-(modules|loaders)$/.test(name))) {
        const links = list(path.join(root, collection), { withFileTypes: true }).filter((entry) => entry.isSymbolicLink() && moduleLoaded(entry.name, null, null, dev));
        for (const { name } of links)
            if (!isDirectory(path.join(root, collection, name))) broken.push(collection + "/" + name + " is a link to no directory: the boot stops on it");
    }
    return broken;
}

// Reconstructs a boot-free thread registry from module threads.mjs files when no live registry JSON is provided. It reads
// the files the master reads (@boilerplate/core/thread-discovery.mjs) and keeps their order, because the first thread of
// a role represents its `once` tests. `failures` names every declaration it could not read, in whole or in part:
// the threads behind them are unknown, so the inventory carries these lines on.
export function discoverThreadRegistry({ root, parser, dev = true, readdir = fs.readdirSync }) {
    const { entries, failures } = moduleInventory([root], readdir);
    const modules = entries.filter((m) => !m.collection.endsWith("-general"));
    const threads = {};
    const declaredIn = new Map(); // thread → its threads.mjs
    for (const m of modules) {
        if (!moduleLoaded(m.module, null, null, dev)) continue;
        const file = path.join(m.root, m.collection, m.module, "threads.mjs");
        const where = "threads.mjs in " + m.collection + "/" + m.module + ": ";
        const unsupported = (why) => failures.push("unsupported " + where + why);
        const unread = new Set();
        // Any of them can stop the boot, also one that decides no test (an icon).
        const unresolved = (at, what) => {
            unread.add(at[0]);
            unsupported((at.join(".") || "the declaration") + " holds a " + what);
        };
        try {
            // lstat: a dangling link is a declaration that cannot be read, not a module without one.
            if (!fs.lstatSync(file, { throwIfNoEntry: false })) continue;
            const { refused, answer, arrow } = declaredThreads(parser.parse(fs.readFileSync(file, "utf8"), { ecmaVersion: "latest", sourceType: "module", allowHashBang: true }));
            if (refused) unsupported(refused);
            // The master passes the module context as `this`, which an arrow function does not take. starter.mjs sets
            // NODE_ENV to exactly one of these two values before it reads any declaration.
            const found = literalValue(answer, { module: arrow ? undefined : m.module, mode: dev ? "development" : "production", unresolved });
            if (!refused && !isPlainObject(found) && unread.size === 0) unsupported("the default export does not return an object");
            for (const [name, def] of Object.entries(isPlainObject(found) ? found : {})) {
                const why = unread.has(name) ? null : refusedDefinition(def);
                // The master and its threads merge the files in another order, so they can keep different definitions.
                if (declaredIn.has(name)) unsupported("thread " + name + " is also declared in " + declaredIn.get(name));
                else if (why) unsupported("thread " + name + why);
                else if (isPlainObject(def)) threads[name] = def;
                declaredIn.set(name, m.collection + "/" + m.module);
            }
        } catch (err) {
            failures.push("unreadable " + where + err.message);
        }
    }
    // The master's own check of the whole set. After a failure the set is incomplete and a missing thread is no news.
    if (failures.length === 0) {
        try {
            resolveDependencies(threads);
        } catch (err) {
            failures.push("unsupported threads.mjs declarations: " + err.message);
        }
    }
    return { dev, threads, failures };
}

export function resolveOnceRepresentative(once, loader, threadDef, registry) {
    if (!once) return false;
    const role = loader.startsWith("selftest@") ? loader.slice("selftest@".length) : "";
    if (!role || !Object.hasOwn(threadDef?.roles ?? {}, role)) return false;
    const threadNames = Object.keys(registry.threads);
    const rep = threadNames.find((name) => {
        const def = registry.threads[name];
        return Boolean(def?.roles?.[role]) && def.lifecycle !== "task" && def.lifecycle !== "manual";
    });
    return rep || false;
}

// The application a deployment's root files name by their starter (`D250.mjs` is D250, the running ß.STARTER), or null.
export const starterOf = (rootFiles) => (Array.isArray(rootFiles) ? rootFiles.find((f) => typeof f === "string" && f.endsWith(".mjs"))?.slice(0, -4) : undefined) ?? null;

export function applicationId(root) {
    const scopeFile = path.join(root, "deployment-scope.json");
    if (fs.existsSync(scopeFile)) {
        try {
            const starter = starterOf(JSON.parse(fs.readFileSync(scopeFile, "utf8")).applicationFiles);
            if (starter) return starter;
        } catch {
            // fall through to directory name
        }
    }
    return path.basename(path.resolve(root));
}
