#!/usr/bin/env node
// @DOC Offline table of the input forms that the master and the selftest loader distinguish: for each form the static inventory agrees with the real code or names what it cannot establish.
// Decision: this file stays whole, above the 250-line goal. It is one table: split, a missing form would be hard to see.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadParser } from "./import-specifiers.mjs";
import { buildStaticInventory, discoverThreadRegistry, normalizeRunnerInventory } from "./selftest-inventory.mjs";
import { reconcileInventories } from "./selftest-reconcile.mjs";
import { runnerInventories, writeFiles } from "./test-selftest-runner-fixture.mjs";

const SELF = fs.realpathSync(fileURLToPath(import.meta.url));
const parser = loadParser();
if (parser === null) {
    const res = spawnSync(process.execPath, ["--expose-internals", SELF], { stdio: "inherit" });
    process.exit(res.status ?? 1);
}

const body = 'export default async function () { throw new Error("MUST NOT RUN"); }\n';
const threads = (definition) => "export default function () {\n    return { " + definition + " };\n}\n";
const WORKER = { "app-modules/base/threads.mjs": threads("worker: { roles: {} }"), "app-modules/base/selftest/one.mjs": body };
// Marks a form that the real master, thread registry or loader refuses with an error. Without it the static inventory
// names a form that the real code accepts or handles in another way: it is stricter there, never silent.
const REFUSED = true;
const problems = [];
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "selftest-forms-")));
let count = 0;

// expected: null, the static inventory is complete and agrees with the runner; or the text of its one diagnostic.
async function form(name, files, expected, { refused = false, links = {}, mode = "development" } = {}) {
    process.env.NODE_ENV = mode;
    const root = path.join(tmp, String(count++));
    try {
        writeFiles(root, { ...WORKER, ...files });
        for (const [link, target] of Object.entries(links)) {
            fs.mkdirSync(path.dirname(path.join(root, link)), { recursive: true });
            fs.symlinkSync(target, path.join(root, link));
        }
        const options = { skipHeavy: true };
        const staticInventory = buildStaticInventory({
            root,
            application: "AppOne",
            registry: discoverThreadRegistry({ root, parser, dev: mode === "development" }),
            parser,
            options,
        });
        const { complete, incomplete } = staticInventory;
        if (refused) await assert.rejects(runnerInventories(root, options), "the real code accepts this form");
        if (expected !== null)
            return assert.ok(!complete && incomplete.length === 1 && incomplete[0].includes(expected), "expected " + expected + ", got " + JSON.stringify(incomplete));
        assert.deepEqual(incomplete, []);
        const runnerInventory = normalizeRunnerInventory({ application: "AppOne", liveThreads: await runnerInventories(root, options) });
        const { differences } = reconcileInventories({ staticInventory, runnerInventory });
        assert.equal(differences.length, 0, differences.join("; "));
        return staticInventory;
    } catch (e) {
        problems.push(name + ": " + e.message);
    }
}

// --- Thread declarations: a second module beside the valid worker. ---
const second = (source) => ({ "app-modules/second/threads.mjs": source, "app-modules/second/selftest@servers/role.mjs": body });
const VALUE = "that cannot be read without running it";
const NAME = "holds a computed name that does not resolve to a string";
const SHAPE = "the default export is not a function that only returns an object";
const THREAD_FILES = [
    ["function", threads("second: { roles: { servers: {} } }"), null],
    ["async function", "export default async function (b) { return { second: { roles: { servers: {} } } }; }", null],
    ["arrow function", "export default () => ({ second: { roles: { servers: {} } } });", null],
    ["no thread", threads(""), null],
    ["exported object", "export default { second: { roles: {} } };", SHAPE, REFUSED],
    ["class", "export default class {}", SHAPE, REFUSED],
    ["no default", "export const second = {};", "holds", REFUSED],
    ["generator", "export default function* () { return { second: { roles: {} } }; }", SHAPE],
    ["name of a function", "function f() { return {}; }\nexport default f;", "holds a FunctionDeclaration"],
    ["import", 'import "node:fs";\n' + threads("second: {}"), "holds a ImportDeclaration"],
    ["constant that throws", "const x = null.x;\n" + threads("second: {}"), "holds a VariableDeclaration"],
    ["statement before the return", "export default function () { const x = null.x; return { second: {} }; }", SHAPE, REFUSED],
    ["branch", "export default function () { if (this) return {}; return { second: {} }; }", SHAPE],
    ["no return value", "export default function () { return; }", SHAPE],
    ["returned null", "export default function () { return null; }", "does not return an object"],
    ["returned array", "export default function () { return [{}]; }", "does not return an object"],
    ["returned text", 'export default function () { return "ab"; }', "does not return an object"],
    ["parameter that hides process", 'export default function (process) { return { second: { lifecycle: process.env.NODE_ENV === "x" ? "task" : "service" } }; }', SHAPE, REFUSED],
    ["destructured parameter", "export default function ({ a: { b } }) { return { second: {} }; }", SHAPE, REFUSED],
    ["function that hides process", "export default function process() { return { second: { lifecycle: process.env.NODE_ENV } }; }", SHAPE, REFUSED],
    ["this in an arrow function", "export default () => ({ [this.module]: {} });", "the declaration " + NAME, REFUSED],
    ["syntax error", "export default { syntax error;", "unreadable threads.mjs in app-modules/second"],
];
const DEFINITIONS = [
    ["computed name", "[this.module]: { roles: { servers: {} } }", null],
    ["run mode", 'second: { lifecycle: process.env.NODE_ENV !== "production" ? "service" : "task", roles: { servers: {} } }', null],
    ["every lifecycle", '"a": { lifecycle: "task" }, b: { lifecycle: "manual" }, c: { lifecycle: "essential" }, 7: { lifecycle: "service" }', null],
    ["repeated name", 'second: { lifecycle: "task" }, second: { roles: { servers: {} } }', null],
    ["roles left undefined", "second: { roles: undefined }", null],
    ["every property type", 'second: { roles: { servers: { a: "x", b: -1, c: !0, d: null, e: [1], f: {}, g: undefined, h: `t` } } }', null],
    ["dependency and bound thread", 'second: { dependency: "worker" }, m: { lifecycle: "manual" }, n: { lifecycle: "manual", boundTo: "m", persona: undefined }', null],
    ["call in the lifecycle", "second: { lifecycle: pick() }", "second.lifecycle holds a CallExpression", REFUSED],
    ["call in another property", "second: { icon: pick() }", "second.icon holds a CallExpression", REFUSED],
    ["variable in a role", "second: { roles: { servers: { build: name } } }", "second.roles.servers.build holds a Identifier"],
    ["spread", "second: { ...shared }", "second holds a SpreadElement", REFUSED],
    ["getter", "second: { get roles() { return null.x; } }", "second holds a Property"],
    ["method", "second: { roles() {} }", "second.roles holds a FunctionExpression"],
    ["prototype", "second: { __proto__: { roles: { servers: {} } } }", "second holds a __proto__ key"],
    ["unknown name", "[name]: {}", "the declaration " + NAME, REFUSED],
    // The master takes each of these names as its text ("undefined", "null", "1"): most likely a mistake, so it is named.
    ...["undefined", "null", "1", "-1", "true", "1n", "/x/", "{}", "[]", "wave()"].flatMap((name) => [
        ["thread name " + name, "[" + name + "]: { roles: { servers: {} } }", "the declaration " + NAME],
        ["role name " + name, "second: { roles: { servers: {}, [" + name + "]: {} } }", "second.roles " + NAME],
        ["property name " + name, "second: { roles: { servers: { [" + name + "]: 1 } } }", "second.roles.servers " + NAME],
    ]),
    ["computed text names", '[`second`]: { ["roles"]: { ["ser" === "ser" ? "servers" : "x"]: { ["build"]: "x" } } }', null],
    ["comparison with an operand read in part", 'second: { lifecycle: [wave()] === 1 ? "task" : "service" }', "second.lifecycle holds a ConditionalExpression", REFUSED],
    ["condition that is read in part", 'second: { lifecycle: { x: wave() } ? "task" : "service" }', "second.lifecycle holds a ConditionalExpression", REFUSED],
    ["thread null", "second: null", "thread second is not an object", REFUSED],
    ["thread undefined", "second: undefined", "thread second is not an object", REFUSED],
    ["thread number", "second: 1", "thread second is not an object"],
    ["thread array", "second: []", "thread second is not an object"],
    ["thread expression", "second: /x/", "thread second is not an object"],
    ["unknown lifecycle", 'second: { lifecycle: "often" }', 'thread second has the unknown lifecycle "often"'],
    ["empty lifecycle", 'second: { lifecycle: "" }', "unknown lifecycle"],
    ["roles null", "second: { roles: null }", "thread second: roles is not an object"],
    ["roles text", 'second: { roles: "ab" }', "thread second: roles is not an object"],
    ["roles array", 'second: { roles: ["servers"] }', "thread second: roles is not an object"],
    ["roles number", "second: { roles: 1 }", "thread second: roles is not an object"],
    ["role null", "second: { roles: { servers: null } }", "thread second: role servers is not an object", REFUSED],
    ["role undefined", "second: { roles: { servers: undefined } }", "thread second: role servers is not an object", REFUSED],
    ["role boolean", "second: { roles: { servers: true } }", "thread second: role servers is not an object"],
    ["role number", "second: { roles: { servers: 0 } }", "thread second: role servers is not an object"],
    ["role text", 'second: { roles: { servers: "ab" } }', "thread second: role servers is not an object"],
    ["role array", "second: { roles: { servers: [1] } }", "thread second: role servers is not an object"],
    ["absent dependency", 'second: { dependency: "absent" }', 'Thread "second" depends on "absent"', REFUSED],
    ["empty dependency entry", "second: { dependency: [, ] }", "unsupported threads.mjs declarations", REFUSED],
    ["dependency cycle", 'second: { dependency: "third" }, third: { dependency: "second" }', "Circular dependency", REFUSED],
    ["persona of a service", 'second: { persona: "launch" }', "is not manual", REFUSED],
    ["bound to a service", 'second: { lifecycle: "manual", boundTo: "worker" }', "which is not a manual thread", REFUSED],
    ["name of another module's thread", "worker: { roles: { servers: {} } }", "thread worker is also declared in app-modules/base"],
].map(([name, definition, ...rest]) => ["definition with " + name, threads(definition), ...rest]);

// --- What one test file exports. ---
const FLAGS = ["system", "destructive", "serial", "isolated", "benchmark", "heavy", "external", "once", "treeWide", "ownDriveOnly"];
const VALUES = ['"text"', '" text "', '""', '"  "', "`t`", "5", "0", "true", "false", "null", "undefined", "{}", "[]"];
const NOT_A_TEST = "has a default export that is not a function";
const UNDECIDED = "has a default export that cannot be read without running it";
const DECLARED = "declares `heavy` with a value " + VALUE;
const EXPORTS = [
    ["arrow function", "export default async () => {};", null],
    ["generator", "export default function* () {}", null],
    ["class", "export default class {}", null],
    ["constant function by name", "const run = async () => {};\nexport { run as default };", null],
    ["declared function by name", "async function run() {}\nexport default run;", null],
    ["no default", "export const system = true;", "has no default export"],
    ["namespace as default", 'export * as default from "../flags.mjs";', "has no default export"],
    ...["42", '"x"', "{}", "[]", "1 + 1", "!0", "`x`"].map((value) => ["default " + value, "export default " + value + ";", NOT_A_TEST]),
    ["object by name", "const test = {};\nexport default test;", NOT_A_TEST],
    ["call as default", "export default Object(async () => {});", UNDECIDED],
    ["name of a name", "const a = async () => {};\nconst b = a;\nexport default b;", UNDECIDED],
    ["reassigned default", "export default function run() {}\nrun = 1;", UNDECIDED],
    ["reassigned class default", "class Run {}\nRun = 1;\nexport { Run as default };", UNDECIDED],
    ["default of another file", 'export { unrelated as default } from "../flags.mjs";', UNDECIDED],
    ["flag function", "export function heavy() {}\n" + body, null],
    ["flag class", "export class heavy {}\n" + body, null],
    ["flag function for a true flag", "export function system() {}\n" + body, null],
    ["reassigned flag function", "export function heavy() {}\nheavy = undefined;\n" + body, DECLARED],
    ["reassigned flag class", "export class heavy {}\nheavy = undefined;\n" + body, DECLARED],
    ["flag reassigned in a pattern", "export function heavy() {}\n({ heavy } = {});\n" + body, DECLARED],
    ["flag reassigned in a function", "export function heavy() {}\nfunction f() { heavy = undefined; }\nf();\n" + body, DECLARED],
    ["let flag", 'export let heavy = "slow";\nheavy = undefined;\n' + body, DECLARED],
    ["var flag", 'export var heavy = "slow";\n' + body, DECLARED],
    ["flag by name", 'const slow = "slow";\nexport { slow as heavy };\n' + body, DECLARED],
    ["flag by a text name", 'const slow = "slow";\nexport { slow as "heavy" };\n' + body, DECLARED],
    ["destructured flag", 'export const { heavy } = { heavy: "slow" };\n' + body, DECLARED],
    ["flag from an array", 'export const [heavy = "slow"] = [];\n' + body, DECLARED],
    ["computed flag", 'export const heavy = "a" + "b";\n' + body, DECLARED],
    ["flag that reads the run mode", "export const heavy = process.env.NODE_ENV;\n" + body, DECLARED],
    ["flag of another file", 'export { heavy } from "../flags.mjs";\n' + body, DECLARED],
    ["namespace as a flag", 'export * as heavy from "../flags.mjs";\n' + body, DECLARED],
    ["every name of another file", 'export * from "../flags.mjs";\n' + body, "re-exports every name of ../flags.mjs"],
    ["import of an existing file", 'import "../flags.mjs";\nexport const heavy = "slow";\n' + body, null],
    ["import of a missing file", 'import "./missing.mjs";\nexport const heavy = "slow";\n' + body, "imports ./missing.mjs, which does not resolve to a file"],
    ["import that is no valid URL path", 'import "../100%.mjs";\n' + body, "imports ../100%.mjs, which does not resolve to a file"],
    ["import with an encoded slash", 'import "./a%2Fb.mjs";\n' + body, "imports ./a%2Fb.mjs, which does not resolve to a file"],
    ["syntax error", "export default {", "cannot be parsed"],
    ["top-level return", 'export const heavy = "slow";\n' + body + "return;", "cannot be parsed"],
];

// --- Where the loader looks: collections, modules, directories and files, for threads and roles with mode names too. ---
const PLACES = { "app-modules/base/threads.mjs": threads("worker: { roles: {} }") };
PLACES["app-modules/second/threads.mjs"] = threads(
    'second: { roles: { prod: { dev: 1 }, dev: {}, servers: { build: "main", n: -1, on: true, none: null }, worker: {}, web: {} } }',
);
PLACES["app-modules/third/threads.mjs"] = threads("prod: { roles: { servers: {} } }");
PLACES["app-general/ignored/threads.mjs"] = threads("ignored: {}");
PLACES["app-loaders/early/threads.mjs"] = threads("early: {}");
PLACES["app-modules/gated@prod/threads.mjs"] = threads("gated: {}");
const SUFFIXES = [
    "",
    "@",
    "@worker",
    "@second",
    "@dev",
    "@prod",
    "@servers",
    "@servers.build:main",
    "@servers.n:-1",
    "@servers.on:true",
    "@servers.none:null",
    "@prod.dev:1",
    "@web",
    "@none",
    ".x",
];
const FILES = ["a", "a@", "a@worker", "a@second", "a@dev", "a@prod", "a@servers", "b.c", "b.d@worker", "e@worker@dev", ".f", "@worker"];
for (const suffix of SUFFIXES) for (const file of FILES) PLACES["app-modules/places/selftest" + suffix + "/" + file + ".mjs"] = body;
for (const place of [
    "a@worker-modules/m1",
    "a@none-modules/m2",
    "a@-modules/m3",
    "@a@second-modules/m4",
    "a@dev-modules/m5",
    "a@prod-modules/m6",
    "app-modules/m7@dev",
    "app-modules/m8@prod",
    "app-modules/m9@worker",
])
    PLACES[place + "/selftest/placed.mjs"] = body;
Object.assign(PLACES, {
    "app-modules/places/selftest/upper.MJS": body,
    "app-modules/places/selftest/dir.mjs/nested.mjs": body,
    "app-modules/places/selftest/include/helper.mjs": body,
    "app-modules/plain/selftest": "a file",
});
for (const [i, json] of ['{"serial":" text "}', '{"serial":""}', '{"serial":5}', "{}", "null", "{"].entries()) {
    PLACES["app-modules/serial" + i + "/selftest.json"] = json;
    PLACES["app-modules/serial" + i + "/selftest@web/isolated.mjs"] = 'export const isolated = "private";\n' + body;
}
const LINKS = {
    "app-modules/places/selftest/link.mjs": "a.mjs",
    "app-modules/linked/selftest": "../places/selftest",
    "app-modules/dangling/selftest": "nowhere",
    "app-modules/whole": "places",
};

try {
    for (const [name, source, expected, refused] of [...THREAD_FILES, ...DEFINITIONS]) await form("threads.mjs, " + name, second(source), expected, { refused });
    await form("threads.mjs, dangling link", {}, "unreadable threads.mjs in app-modules/second", { links: { "app-modules/second/threads.mjs": "missing.mjs" } });
    await form("threads.mjs, directory", { "app-modules/second/threads.mjs/x": "" }, "unreadable threads.mjs in app-modules/second");
    await form("threads.mjs, lifecycle that is no JSON", second(threads("second: { lifecycle: 1n }")), "threads.mjs in app-modules/second");
    // A name that only one run mode gives.
    const only = (mode, text) => "[process.env.NODE_ENV === " + JSON.stringify(mode) + " ? " + JSON.stringify(text) + " : undefined]: ";
    for (const given of ["development", "production"])
        for (const mode of ["development", "production"]) {
            const names = {
                thread: [only(given, "second") + "{ roles: { servers: {} } }", "the declaration "],
                role: ["second: { roles: { " + only(given, "servers") + "{} } }", "second.roles "],
                property: ["second: { roles: { servers: { " + only(given, "build") + '"x" } } }', "second.roles.servers "],
            };
            for (const [name, [definition, place]] of Object.entries(names))
                await form(name + " name only in " + given + ", read in " + mode, second(threads(definition)), given === mode ? null : place + NAME, { mode });
        }
    // An item has a diagnostic only where the master or the loader reads it: the same mode, thread and collection gates.
    for (const [mode, own, other] of [
        ["development", "dev", "prod"],
        ["production", "prod", "dev"],
    ]) {
        for (const [kind, target] of Object.entries({ "to a file": "../app-modules/base/threads.mjs", "to nowhere": "missing" })) {
            const link = async (place, expected) =>
                await form("link " + kind + ", " + place + " in " + mode, { "ext-modules/README.md": "" }, expected, {
                    mode,
                    refused: expected !== null,
                    links: { [place]: target },
                });
            for (const place of ["app-modules/second", "ext-modules/second", "ext-loaders/second", "ext@none-modules/second", "ext-modules/second@" + own])
                await link(place, place + " is a link to no directory");
            for (const place of ["app-modules/second@" + other, "ext-modules/second@" + other, "ext-general/second"]) await link(place, null);
        }
        const broken = { "broken.mjs": "export default {", "number.mjs": "export default 1;", "import.mjs": 'import "../100%.mjs";\n' + body };
        for (const [name, source] of Object.entries(broken)) {
            const files = { "app-modules/extra/100%.mjs": "" };
            for (const place of [
                "app-modules/extra@" + other + "/selftest/",
                "app-modules/extra/selftest@" + other + "/",
                "ext@none-modules/extra/selftest/",
                "ext-loaders/early/selftest/",
            ])
                files[place + name] = source;
            files["app-modules/extra/selftest/a@" + other + ".mjs"] = source;
            await form("unread test file " + name + " in " + mode, files, null, { mode });
            await form(
                "read test file " + name + " in " + mode,
                { ...files, ["app-modules/extra@" + own + "/selftest/" + name]: source },
                "app-modules/extra@" + own + "/selftest/" + name,
                { mode },
            );
        }
        await form(
            "module name twice, never together in " + mode,
            { ["a-modules/x@" + other + "/x"]: "", ["b-modules/x@" + other + "/x"]: "", "a@worker-modules/y/x": "", "a@none-modules/y/x": "" },
            null,
            { mode },
        );
    }
    await form("module name in two collections", { "b-modules/base/x.txt": "" }, 'module name "base"');
    const ported = { "app-modules/base/selftest@servers.port:1/ported.mjs": body };
    await form("directory that targets a port nobody has", ported, null);
    await form("directory that targets a port", { ...ported, ...second(threads("second: { roles: { servers: { port: 1 } } }")) }, "selftest@servers.port:1 targets a port");
    await form("selftest directory, link to itself", {}, null, { links: { "app-modules/looped/selftest": "selftest" } });

    for (const [name, source, expected] of EXPORTS)
        await form(
            "test file, " + name,
            { "app-modules/flags/flags.mjs": 'export const heavy = "slow";\nexport const unrelated = 1;\n', "app-modules/flags/selftest/case.mjs": source },
            expected,
        );
    const values = { "app-modules/second/threads.mjs": threads("second: { roles: { servers: {} } }, third: { roles: { servers: {} } }") };
    for (const flag of FLAGS)
        for (const [i, value] of VALUES.entries())
            for (const dir of ["selftest", "selftest@servers"])
                values["app-modules/flags/" + dir + "/" + flag + i + dir.length + ".mjs"] = "export const " + flag + " = " + value + ";\n" + body;
    const flagged = await form("test file, every flag with every literal", values, null);
    if (flagged) assert.equal(flagged.threads.second.testCount, 2 * FLAGS.length * VALUES.length + 1);

    for (const [mode, other] of [
        ["development", "prod"],
        ["production", "dev"],
    ]) {
        const files = { "app-modules/second/threads.mjs": threads("second: { roles: { " + other + ": {} } }"), ["app-modules/second/selftest@" + other + "/role.mjs"]: body };
        const role = await form("role " + other + " in " + mode, files, null, { mode });
        if (role) assert.ok(role.threads.second.tests["second/role"] && !role.threads.worker.tests["second/role"], "only the thread with the role loads its directory");
        const placed = await form("places in " + mode, PLACES, null, { links: LINKS, mode });
        if (placed) assert.ok(placed.threads.second.tests["places/b.c"].source.includes("selftest@web") && placed.duplicateKeys.length > 100, "the places must overlap");
    }
    // A registry file (--registry) and a runner answer name what they do not state; nothing is assumed for them.
    const unstated = (registry) => {
        try {
            return buildStaticInventory({ root: path.join(tmp, "0"), registry, parser }).incomplete;
        } catch (e) {
            return ["no inventory: " + e.message];
        }
    };
    const worker = { lifecycle: "service", roles: {} };
    for (const [name, registry, expected] of [
        ["complete", { dev: true, threads: { worker } }, null],
        ["without a run mode", { threads: { worker } }, "the thread registry does not state its run mode"],
        ["without threads", { dev: true }, "no thread is declared"],
        ["with an empty thread", { dev: true, threads: { worker, second: null } }, "thread second is not an object"],
        ["with an empty role", { dev: true, threads: { worker, second: { roles: { servers: null } } } }, "thread second: role servers is not an object"],
    ]) {
        count++;
        const incomplete = unstated(registry);
        if (expected === null ? incomplete.length > 0 : !incomplete.some((line) => line.includes(expected)))
            problems.push("registry file " + name + ": got " + JSON.stringify(incomplete));
    }
    const answer = { lifecycle: "service", roles: [], pending: 0, duplicateKeys: [], tests: [] };
    assert.deepEqual(normalizeRunnerInventory({ application: "AppOne", liveThreads: { worker: answer } }).incomplete, []);
    for (const field of ["lifecycle", "roles", "pending", "duplicateKeys"]) {
        count++;
        const { incomplete } = normalizeRunnerInventory({ application: "AppOne", liveThreads: { worker: { ...answer, [field]: undefined } } });
        if (!incomplete.includes("worker: the runner inventory does not state " + field)) problems.push("runner answer without " + field + ": got " + JSON.stringify(incomplete));
    }
    if (problems.length > 0) throw new Error(problems.length + " of " + count + " forms depart:\n" + problems.join("\n"));

    process.stdout.write("test-selftest-loader-forms OK (" + count + " forms)\n");
} finally {
    fs.rmSync(tmp, { recursive: true, force: true });
}
