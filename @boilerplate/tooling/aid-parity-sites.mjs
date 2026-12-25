// @DOC Site finder of check-aid-parity.mjs: every handler registration in *.channel/*.mjs and every Fox seed onAction, each with the command call or @parity annotation that covers it.
//
// Channel sites. A file whose parent directory ends in ".channel" is read from its AST. A registrar is Reaction,
// Receive, Track or a PascalCase identifier ending in one (GuardedReaction), plus every local name bound to one: the
// value of a destructured { Reaction: X }, and X in `X = <registrar>` or `X = new Proxy(<registrar>, …)`. The name set
// is per file and ignores scope, so it over-counts and never misses a usual registration. Forms:
//   R.<name>(…)   a site, keyed "<file> R.<name>" (a wrapper keeps its own name: GuardedReaction.rename);
//   R[expr](…)    a site keyed "<file> R[]": the handler name is not readable, the site still counts;
//   R as a value  (a call or new argument other than the Proxy target, an object or array value, a member
//                 assignment) keyed "<file> R(escaped)": handlers registered elsewhere are not readable here.
// A member such as Route.onReceive(…) is no site: its callee object is not a registrar.
//
// Fox sites. A seed file documents*/<dir>/<seed>.mjs with an onAction property. Its source is a read("<x>") sidecar
// at <dir>/<seed>/<x> or an inline string. Any other form, a missing sidecar or an unparsable source keys the site
// "<file> onAction(unresolved)": it stays a site and is never dropped.
//
// Coverage. A channel site is covered by a `….commands.<name>(…)` call inside its arguments, <name> declared in some
// module's commands*/ directory, or by an @parity line in the comment block directly above the site's first line. A
// Fox site is covered by a call NS.<leaf>(…) only when the relation is established: NS is a key of the object a
// hooks*/vmNamespace*.mjs file returns, and the same module maps <leaf> to this.commands.<leaf>. A name match alone
// (Camera.photo()) covers nothing. An @parity line in any comment of the seed or its sidecar covers a Fox site.
//
// Pitfall: a channel/ or channel@<role>/ directory and a registration inside include/ are outside this scan; the
// escaped form shows a registrar handed out of a scanned file.

import fs from "node:fs";
import path from "node:path";
import { walk } from "./import-sites.mjs";

const SUFFIXES = ["general", "loaders", "modules"];
const REGISTRAR = /^(?:[A-Z][A-Za-z0-9_$]*)?(Reaction|Receive|Track)$/;
const EXACT = /^(Reaction|Receive|Track)$/;
const AID = /^aid:([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+):([A-Za-z0-9_]+)(?:\s|$)/;
const CRUD = /^crud:([A-Za-z0-9_-]+)\.([A-Za-z0-9_.-]+)(?:\s|$)/;
const EXCEPTION = /^(ui-only|fox-only):\s*(\S.*)$/;

const isCollection = (name) => SUFFIXES.some((suffix) => name.endsWith("-" + suffix));
const bare = (name) => name.split("@")[0];
const keyName = (key) => (key.type === "Identifier" ? key.name : key.type === "Literal" ? String(key.value) : null);

export function parseSource(parser, text, comments = []) {
    return parser.parse(text, {
        ecmaVersion: "latest",
        sourceType: "module",
        locations: true,
        allowHashBang: true,
        allowAwaitOutsideFunction: true,
        allowReturnOutsideFunction: true,
        onComment: comments,
    });
}

// Every node with its parent, the key it sits under and its grandparent, depth first.
function visit(node, fn, parent = null, key = null, grand = null) {
    if (node === null || typeof node !== "object" || typeof node.type !== "string") return;
    fn(node, parent, key, grand);
    for (const [name, value] of Object.entries(node)) {
        if (name === "loc") continue;
        if (Array.isArray(value)) for (const child of value) visit(child, fn, node, name, parent);
        else if (value !== null && typeof value === "object" && typeof value.type === "string") visit(value, fn, node, name, parent);
    }
}

// One @parity annotation: { form, text } with form aid | crud | ui-only | fox-only, or form null when malformed.
export function parseParity(rest) {
    const text = rest.trim();
    let match = AID.exec(text);
    if (match !== null) return { form: "aid", module: match[1], aid: match[2], op: match[3], text: "aid:" + match[1] + "." + match[2] + ":" + match[3] };
    match = CRUD.exec(text);
    if (match !== null) return { form: "crud", text: "crud:" + match[1] + "." + match[2] };
    match = EXCEPTION.exec(text);
    if (match !== null) return { form: match[1], reason: match[2].trim(), text: match[1] + ": " + match[2].trim() };
    return { form: null, text };
}

// The @parity annotations of some comments, one per line that holds the marker.
function annotationsOf(comments) {
    const found = [];
    for (const comment of comments) {
        for (const [index, raw] of comment.value.split("\n").entries()) {
            const at = raw.indexOf("@parity");
            if (at < 0) continue;
            found.push({ line: comment.loc.start.line + index, ...parseParity(raw.slice(at + "@parity".length)) });
        }
    }
    return found;
}

// The comments that form the block directly above `line`: each starts its own line and ends on the line before the next.
function blockAbove(comments, lines, line) {
    const block = [];
    let next = line;
    for (let i = comments.length - 1; i >= 0; i--) {
        const comment = comments[i];
        if (comment.loc.end.line >= next) continue;
        if (comment.loc.end.line !== next - 1) break;
        if (lines[comment.loc.start.line - 1].slice(0, comment.loc.start.column).trim() !== "") break;
        block.unshift(comment);
        next = comment.loc.start.line;
    }
    return block;
}

// The declared command names: the file names of every module's commands*/ directory, up to the first "@" or ".".
function declaredCommands(files, rel) {
    const names = new Set();
    for (const file of files) {
        const parts = rel(file).split("/");
        if (parts.length === 4 && /^commands(@.*)?$/.test(parts[2])) names.add(parts[3].split(/[@.]/)[0]);
    }
    return names;
}

function commandsLeaf(node) {
    if (node.type !== "MemberExpression" || node.computed) return null;
    const object = node.object;
    if (object.type !== "MemberExpression" || object.computed || keyName(object.property) !== "commands") return null;
    return { name: keyName(node.property), self: object.object.type === "ThisExpression" };
}

// NS -> the command leaves it reaches: hooks*/vmNamespace*.mjs return keys, joined with the same module's
// `<leaf>: … this.commands.<leaf>(…)` properties.
function foxLeaves(parser, files, rel, commands, failures) {
    const byModule = new Map();
    for (const file of files) {
        const parts = rel(file).split("/");
        if (parts.length < 3) continue;
        const module = parts[0] + "/" + parts[1];
        byModule.set(module, [...(byModule.get(module) ?? []), file]);
    }
    const leaves = new Map();
    for (const [, list] of byModule) {
        const hooks = list.filter((file) => {
            const parts = rel(file).split("/");
            return parts.length === 4 && /^hooks(@.*)?$/.test(parts[2]) && parts[3].startsWith("vmNamespace");
        });
        if (hooks.length === 0) continue;
        const namespaces = new Set();
        const mapped = new Set();
        for (const file of hooks) {
            try {
                visit(parseSource(parser, fs.readFileSync(file, "utf8")), (node) => {
                    if (node.type !== "ReturnStatement" || node.argument?.type !== "ObjectExpression") return;
                    for (const property of node.argument.properties) if (property.type === "Property" && keyName(property.key) !== null) namespaces.add(keyName(property.key));
                });
            } catch (error) {
                failures.push(rel(file) + ": " + error.message);
            }
        }
        for (const file of list) {
            const text = fs.readFileSync(file, "utf8");
            if (!text.includes("commands.")) continue;
            try {
                visit(parseSource(parser, text), (node) => {
                    if (node.type !== "Property" || node.computed) return;
                    const leaf = keyName(node.key);
                    if (leaf === null || !commands.has(leaf)) return;
                    let reaches = false;
                    visit(node.value, (inner) => {
                        const target = commandsLeaf(inner);
                        if (target !== null && target.self && target.name === leaf) reaches = true;
                    });
                    if (reaches) mapped.add(leaf);
                });
            } catch (error) {
                failures.push(rel(file) + ": " + error.message);
            }
        }
        for (const namespace of namespaces) leaves.set(namespace, new Set([...(leaves.get(namespace) ?? []), ...mapped]));
    }
    return leaves;
}

// The registrar names of one channel file: name -> kind.
function registrarsOf(ast) {
    const names = new Map();
    const kindOf = (name) => names.get(name) ?? (REGISTRAR.test(name) ? REGISTRAR.exec(name)[1] : null);
    let grew = true;
    while (grew) {
        grew = false;
        const add = (name, kind) => {
            if (kind === null || names.has(name)) return;
            names.set(name, kind);
            grew = true;
        };
        visit(ast, (node, parent) => {
            if (node.type === "Property" && parent?.type === "ObjectPattern" && !node.computed && EXACT.test(keyName(node.key) ?? "")) {
                const value = node.value.type === "AssignmentPattern" ? node.value.left : node.value;
                if (value.type === "Identifier") add(value.name, keyName(node.key));
            }
            const pair = node.type === "VariableDeclarator" ? [node.id, node.init] : node.type === "AssignmentExpression" ? [node.left, node.right] : null;
            if (pair === null || pair[0]?.type !== "Identifier" || !pair[1]) return;
            const source = pair[1];
            if (source.type === "Identifier") add(pair[0].name, kindOf(source.name));
            if (source.type === "NewExpression" && source.callee.type === "Identifier" && source.callee.name === "Proxy" && source.arguments[0]?.type === "Identifier")
                add(pair[0].name, kindOf(source.arguments[0].name));
        });
    }
    return kindOf;
}

function escapes(node, parent, key, grand) {
    if (parent === null) return false;
    if (parent.type === "NewExpression" && key === "arguments") return !(parent.callee.type === "Identifier" && parent.callee.name === "Proxy" && parent.arguments[0] === node);
    if (parent.type === "CallExpression" && key === "arguments") return true;
    if (parent.type === "Property" && key === "value") return grand?.type === "ObjectExpression";
    if (parent.type === "ArrayExpression" || parent.type === "SpreadElement") return true;
    return parent.type === "AssignmentExpression" && key === "right" && parent.left.type === "MemberExpression";
}

function channelSites(parser, file, rel, commands, failures) {
    const text = fs.readFileSync(file, "utf8");
    const lines = text.split("\n");
    const comments = [];
    let ast;
    try {
        ast = parseSource(parser, text, comments);
    } catch (error) {
        failures.push(rel + ": " + error.message);
        return [];
    }
    const kindOf = registrarsOf(ast);
    const sites = [];
    const add = (node, registrar, handler, args) => {
        const line = node.loc.start.line;
        const site = { rel, line, type: "channel", kind: kindOf(registrar), key: rel + " " + registrar + handler, handler: registrar + handler, command: null };
        for (const arg of args)
            visit(arg, (inner) => {
                const target = inner.type === "CallExpression" ? commandsLeaf(inner.callee) : null;
                if (site.command === null && target !== null && commands.has(target.name)) site.command = target.name;
            });
        site.annotations = annotationsOf(blockAbove(comments, lines, line));
        sites.push(site);
    };
    visit(ast, (node, parent, key, grand) => {
        if (node.type === "CallExpression" && node.callee.type === "MemberExpression" && node.callee.object.type === "Identifier") {
            const registrar = node.callee.object.name;
            if (kindOf(registrar) !== null) add(node, registrar, node.callee.computed ? "[]" : "." + keyName(node.callee.property), node.arguments);
        }
        if (node.type === "Identifier" && kindOf(node.name) !== null && escapes(node, parent, key, grand)) add(node, node.name, "(escaped)", []);
    });
    return sites;
}

// The onAction source of one seed property: { text, comments } or null when it cannot be read.
function actionSource(parser, file, value) {
    let text = null;
    if (value.type === "Literal" && typeof value.value === "string") text = value.value;
    else if (value.type === "TemplateLiteral" && value.expressions.length === 0) text = value.quasis[0].value.cooked;
    else if (value.type === "CallExpression" && value.arguments.length === 1 && value.arguments[0].type === "Literal" && typeof value.arguments[0].value === "string") {
        const sidecar = path.join(path.dirname(file), path.basename(file, ".mjs"), value.arguments[0].value);
        try {
            text = fs.readFileSync(sidecar, "utf8");
        } catch {
            return null;
        }
    }
    if (text === null) return null;
    const comments = [];
    try {
        return { ast: parseSource(parser, text, comments), comments };
    } catch {
        return null;
    }
}

function foxSites(parser, file, rel, leaves, failures) {
    const text = fs.readFileSync(file, "utf8");
    if (!text.includes("onAction")) return [];
    const comments = [];
    let ast;
    try {
        ast = parseSource(parser, text, comments);
    } catch (error) {
        failures.push(rel + ": " + error.message);
        return [];
    }
    const sites = [];
    visit(ast, (node) => {
        if (node.type !== "Property" || node.computed || keyName(node.key) !== "onAction") return;
        const source = actionSource(parser, file, node.value);
        const site = { rel, line: node.loc.start.line, type: "fox", kind: "onAction", command: null };
        site.handler = source === null ? "onAction(unresolved)" : "onAction";
        site.key = rel + " " + site.handler;
        site.annotations = annotationsOf([...comments, ...(source?.comments ?? [])]);
        if (source !== null)
            visit(source.ast, (inner) => {
                if (site.command !== null || inner.type !== "CallExpression" || inner.callee.type !== "MemberExpression" || inner.callee.computed) return;
                const object = inner.callee.object;
                const leaf = keyName(inner.callee.property);
                if (object.type === "Identifier" && leaves.get(object.name)?.has(leaf)) site.command = object.name + "." + leaf;
            });
        sites.push(site);
    });
    return sites;
}

// Whether an aid route names an existing aid and, where the aid declares a literal operation enum, one of its operations.
function aidChecker(parser, files, rel) {
    const aids = new Map();
    for (const file of files) {
        const parts = rel(file).split("/");
        if (parts.length !== 4 || !/^aid(@.*)?$/.test(parts[2])) continue;
        const id = bare(parts[1]) + "." + parts[3].replace(/\.mjs$/, "").split("@")[0];
        aids.set(id, [...(aids.get(id) ?? []), file]);
    }
    const enums = new Map();
    const operations = (id) => {
        if (enums.has(id)) return enums.get(id);
        let found = null;
        for (const file of aids.get(id)) {
            try {
                visit(parseSource(parser, fs.readFileSync(file, "utf8")), (node) => {
                    if (node.type !== "Property" || keyName(node.key) !== "operation" || node.value.type !== "ObjectExpression") return;
                    for (const inner of node.value.properties) {
                        if (inner.type !== "Property" || keyName(inner.key) !== "enum" || inner.value.type !== "ArrayExpression") continue;
                        found = new Set([...(found ?? []), ...inner.value.elements.filter((e) => e?.type === "Literal").map((e) => String(e.value))]);
                    }
                });
            } catch {
                // An unparsable aid is no evidence for or against the operation.
            }
        }
        enums.set(id, found);
        return found;
    };
    return (annotation) => {
        const id = annotation.module + "." + annotation.aid;
        if (!aids.has(id)) return "names no aid " + id + " (no aid*/" + annotation.aid + ".mjs in a module " + annotation.module + ")";
        const ops = operations(id);
        if (ops !== null && !ops.has(annotation.op)) return "names operation " + annotation.op + ", which aid " + id + " does not declare (" + [...ops].join(", ") + ")";
        return null;
    };
}

// The verdict of one site's annotations: { route, problems }. route is the first valid annotation's text.
function judge(site, checkAid) {
    const problems = [];
    let route = null;
    for (const annotation of site.annotations) {
        const at = site.rel + ":" + annotation.line + " ";
        let problem = null;
        if (annotation.form === null)
            problem = "malformed @parity annotation '" + annotation.text + "' (use aid:<module>.<aid>:<op>, crud:<db>.<col>, ui-only: <reason> or fox-only: <reason>)";
        else if (annotation.form === "ui-only" && site.type !== "channel") problem = "@parity ui-only on a Fox action: a Fox site takes fox-only";
        else if (annotation.form === "fox-only" && site.type !== "fox") problem = "@parity fox-only on a channel handler: a channel site takes ui-only";
        else if (annotation.form === "aid") problem = checkAid(annotation);
        if (problem !== null) problems.push(at + problem);
        else route ??= annotation.text;
    }
    return { route, problems };
}

// { files, sites, failures }: every site under the collections of root, each with { covered, route, problems }.
export function findSites(parser, root) {
    const files = [];
    const seen = new Set();
    for (const name of fs.readdirSync(root).sort()) if (isCollection(name)) walk(path.join(root, name), files, seen);
    const rel = (file) => path.relative(root, file).split(path.sep).join("/");
    const failures = [];
    const commands = declaredCommands(files, rel);
    const leaves = foxLeaves(parser, files, rel, commands, failures);
    const checkAid = aidChecker(parser, files, rel);
    const sites = [];
    for (const file of files) {
        const parts = rel(file).split("/");
        if (parts.length < 3) continue;
        if (parts.at(-2).endsWith(".channel")) sites.push(...channelSites(parser, file, rel(file), commands, failures));
        else if (parts.length >= 5 && /^documents(@.*)?$/.test(parts.at(-3))) sites.push(...foxSites(parser, file, rel(file), leaves, failures));
    }
    for (const site of sites) {
        const { route, problems } = judge(site, checkAid);
        site.route = site.command !== null ? "command " + site.command : route;
        site.problems = problems;
        site.covered = site.route !== null;
    }
    return { files: files.length, sites, failures };
}
