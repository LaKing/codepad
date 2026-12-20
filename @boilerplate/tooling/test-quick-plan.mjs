// @DOC Offline regression of the quick-deploy plan: a host only where the planner's answer and the file's imports are proven, unknown everywhere else, and the last line that says what the deploy restarts.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { loadParser } from "./import-specifiers.mjs";
import { advise } from "./quick-plan.mjs";
import { summarizePlan } from "./quick-plan-summary.mjs";

// Without the framework's acorn the parser comes from Node's internals, so the test runs itself again with them.
if (loadParser() === null && !process.execArgv.includes("--expose-internals")) {
    const child = spawnSync(process.execPath, ["--expose-internals", ...process.argv.slice(1)], { stdio: "inherit" });
    process.exit(child.status ?? 1);
}

const JOB = "fx-modules/alpha/run@worker/job.mjs";
const BASE = {
    "fx-loaders/runner/module.mjs": 'export default function () { this.loadTargetDirectories("run"); }\n',
    [JOB]: "export default 1;\n",
    "fx-modules/alpha/run@worker/ok.mjs": "export default 2;\n",
};
const REGISTRY = {
    dev: true,
    threads: { proxy: { lifecycle: "essential", roles: {} }, worker: { lifecycle: "service", roles: {} }, admin: { lifecycle: "service", roles: { servers: { port: 8001 } } } },
};
const sha256 = (text) => crypto.createHash("sha256").update(text).digest("hex");
const receiptOf = (files) => JSON.stringify({ rootFiles: [], files: Object.fromEntries(Object.entries(files).map(([name, text]) => [name, { sha256: sha256(text), mode: 420 }])) });

const scratchRoot = path.resolve("runtime/temporary");
fs.mkdirSync(scratchRoot, { recursive: true });
const scratch = fs.mkdtempSync(path.join(scratchRoot, "quick-plan-test-"));
let serial = 0;

const last = (text) => text.split("\n").at(-1);

// One case: the source tree is BASE with `files` laid over it (null removes a file), the candidate receipt is that tree,
// the deployed receipt is BASE plus `deployed`. `extra` writes non-receipted entries; `host` overrides the evidence.
function run({ files = {}, deployed = {}, extra = (root) => root, host = {}, options = {} }) {
    const root = path.join(scratch, "case-" + serial++);
    const tree = Object.fromEntries(Object.entries({ ...BASE, ...files }).filter(([, text]) => text !== null));
    for (const [name, text] of Object.entries(tree)) {
        fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
        fs.writeFileSync(path.join(root, name), text);
    }
    extra(root);
    const receipt = receiptOf({ ...BASE, ...deployed });
    const baseline = { "current-receipt": sha256(receipt), "activation-pending": "none", "activation-failed": "none", ...host.baseline };
    const evidence = [
        "quick-evidence 2",
        "baseline " +
            Object.entries(baseline)
                .map(([name, value]) => name + "=" + value)
                .join(" "),
        host.registry === undefined ? "registry " + JSON.stringify(REGISTRY) : host.registry,
        host.receipt === undefined ? "receipt " + Buffer.from(receipt).toString("base64") : host.receipt,
        host.formats ?? "formats unavailable not asked by this case",
        ...(host.bytes ?? []).map(([name, content]) => "bytes " + Buffer.from(content).toString("base64") + " " + name),
    ].join("\n");
    const text = advise({ root, candidate: Buffer.from(receiptOf(tree)), evidence }, options);
    assert.match(last(text), /^restart (noop|scoped|full|refused): /, "every plan ends with what the deploy restarts");
    return text;
}

const line = (name) => new RegExp("^[AMD] " + name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + " -> (.*)$", "m");
function expectLine(text, name, pattern, label) {
    const found = line(name).exec(text);
    assert.ok(found, label + ": a line for " + name + "\n" + text);
    assert.match(found[1], pattern, label + "\n" + text);
}

function throwing() {
    throw new Error("injected");
}

let ran = 0;
try {
    // AC4: every import form the receipt cannot prove makes the line unknown, and the planner's answer stays visible.
    const unknown = [
        ["dynamic import of a literal", 'export default () => import("./ok.mjs");\n', "dynamic import at line 1"],
        ["dynamic import of a variable", "export default (spec) => import(spec);\n", "dynamic import at line 1"],
        [".import() call", 'export default function () {\n    return this.import("x");\n}\n', ".import() call at line 2"],
        ["missing relative file", 'import "./missing.mjs";\n', "unresolved import at line 1: ./missing.mjs"],
        ["re-export of a missing file", 'export * from "./missing.mjs";\n', "unresolved import at line 1: ./missing.mjs"],
        ["bare package", 'import x from "lodash";\nexport default x;\n', "unresolved import at line 1: lodash"],
        ["absolute path", 'import "/abs.mjs";\n', "unresolved import at line 1: /abs.mjs"],
        ["file: URL", 'import "file:///abs.mjs";\n', "unresolved import at line 1: file:///abs.mjs"],
        ["percent escape", 'import "./a%20b.mjs";\n', "unresolved import at line 1: ./a%20b.mjs"],
        ["not a module file", 'import "./ok.txt";\n', "unresolved import at line 1: ./ok.txt"],
    ];
    for (const [label, source, issue] of unknown) {
        const text = run({ files: { [JOB]: source } });
        expectLine(text, JOB, new RegExp("^unknown \\(" + issue.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ".*; planner names worker via "), label);
        ran++;
    }
    const vue = "fx-modules/alpha/run@worker/view.vue";
    expectLine(run({ files: { [vue]: "<template><div /></template>\n" } }), vue, /^unknown \(imports of this file type are not checked/, ".vue file");
    ran++;

    // Controls: a built-in and a receipted relative file are proven, so the planner's host is printed.
    for (const [label, source] of [
        ["built-in", 'import fs from "node:fs";\nexport default fs;\n'],
        ["receipted relative file", 'import ok from "./ok.mjs";\nexport default ok;\n'],
        ["no imports", "export default 3;\n"],
    ]) {
        const text = run({ files: { [JOB]: source } });
        expectLine(text, JOB, /^worker \(/, label);
        assert.doesNotMatch(text, /all lines unknown/, label);
        assert.equal(last(text), "restart scoped: wave 1 worker", label);
        ran++;
    }

    // Whole-plan reasons: each makes every line unknown.
    const changed = { [JOB]: "export default 3;\n" };
    const whole = [
        ["no registry", { host: { registry: "registry unavailable" } }, "thread registry unavailable"],
        ["activation record", { host: { baseline: { "activation-pending": "a".repeat(64) } } }, "the host holds code that is not activated (activation-pending.json aaaaaaaaaaaa)"],
        ["failed activation", { host: { baseline: { "activation-failed": "other" } } }, "the host holds code that is not activated (activation-failed.json other)"],
        ["receipt read twice differs", { host: { baseline: { "current-receipt": "b".repeat(64) } } }, "the deployed receipt changed while it was read"],
        ["no parser", { options: { parser: null } }, "no JavaScript parser"],
        // The planner parses every module file itself, so a changed file that does not parse never reaches importIssue.
        ["changed file does not parse", { files: { [JOB]: "export default (\n" } }, "planner: reader discovery incomplete: could not parse "],
        ["malformed loader", { files: { "fx-loaders/broken/module.mjs": "export default (\n" } }, "planner: reader discovery incomplete"],
        ["patterns is a file", { files: { "fx-modules/alpha/patterns": "x\n" } }, "planner"],
        ["planner throws", { options: { plan: throwing } }, "planner error: injected"],
    ];
    for (const [label, input, reason] of whole) {
        const text = run({ ...input, files: { ...changed, ...input.files } });
        assert.ok(text.includes("all lines unknown: " + reason), label + "\n" + text);
        expectLine(text, JOB, /^unknown \(all lines unknown/, label);
        assert.ok(last(text).startsWith("restart full: " + reason), label + ": full restart with its reason\n" + text);
        ran++;
    }

    // An argument error (a removed module) still reports the planner-wide reasons, and a removed file is never hosted.
    const gone = "fx-modules/gone/run@worker/old.mjs";
    const text = run({ files: { ...changed, "fx-loaders/broken/module.mjs": "export default (\n" }, deployed: { [gone]: "export default 0;\n" } });
    assert.ok(text.includes("all lines unknown: planner: reader discovery incomplete"), "argument error keeps the wide reasons\n" + text);
    expectLine(text, gone, /^unknown \(removed; the deployed loaders are not evaluated/, "removed file");
    assert.match(text, /^changes: 1 added, 1 changed, 1 removed$/m, "change counts");
    ran++;

    // No deployed receipt: no hosting at all, and the line names the release the deploy will ask for.
    const without = run({ host: { receipt: "receipt none" } });
    assert.equal(last(without), "restart refused: no current-receipt.json on the host; this deploy needs the full release");
    assert.match(without, /^baseline none: no current-receipt\.json on the host; 3 candidate files; hosting unknown$/m, "no baseline");
    ran++;

    // The contract section: a removed handler with a remaining caller is a refusal, also under a guard; a plain change is a wave.
    const caller = "fx-modules/beta/run@servers/ask.mjs";
    const callerSource = "export default function () {\n    return this.ingress(ß.module.alpha).rpc.lookup.worker();\n}\n";
    const refusal = /^contract refusal: rpc:alpha\/lookup: caller fx-modules\/beta\/run@servers\/ask\.mjs:2 has no handler in the candidate$/m;
    const removedHandler = { files: { [caller]: callerSource }, deployed: { [caller]: callerSource, "fx-modules/alpha/rpc/lookup@worker.mjs": "export default () => 1;\n" } };
    let contract = run(removedHandler);
    assert.match(contract, refusal, "contract refusal\n" + contract);
    assert.equal(last(contract), "restart refused: 1 contract refusal(s); this change needs the full release");
    assert.match(contract, /^rollout refuse: 1 contract refusal\(s\); quick deploy stops, use the full release$/m, "refuse action\n" + contract);
    assert.match(contract, /^contract also full: removed fx-modules\/alpha\/rpc\/lookup@worker\.mjs/m, "full reason kept\n" + contract);
    contract = run({ ...removedHandler, host: { registry: "registry unavailable" } });
    assert.match(contract, refusal, "refusal under a guard\n" + contract);
    contract = run({ files: changed });
    assert.match(contract, /^rollout mixed-wave$/m, "plain change\n" + contract);
    assert.match(contract, /^rollout transition wave 1: restart worker;/m, "wave line\n" + contract);
    ran++;

    // Both sides changed on two threads: no wave order satisfies it, so the whole service restarts.
    const both = {
        "fx-loaders/rpc/module.mjs": 'export default function () { this.loadTargetDirectories("rpc"); }\n',
        "fx-modules/alpha/rpc/lookup@worker.mjs": "export default () => 1;\n",
        [caller]: callerSource,
    };
    const answer = { "fx-modules/alpha/rpc/lookup@worker.mjs": "export default () => 2;\n" };
    const coupled = last(run({ files: { ...both, ...answer, [caller]: callerSource.replace("worker()", "worker(1)") }, deployed: both }));
    assert.equal(coupled, "restart full: coordinated: admin,worker must not serve mixed versions (rpc:alpha/lookup)");
    assert.match(last(run({ files: { ...both, ...answer }, deployed: both })), /^restart scoped: wave 1 /, "one side changed");
    contract = run({ files: { ...both, ...answer, "fx-modules/unknown.txt": "unknown" }, deployed: both });
    assert.match(last(contract), /^restart full:/);
    assert.doesNotMatch(contract, /contract plan error/);
    ran++;

    // Unreadable evidence: the fallback, still ending with the restart.
    assert.match(run({ host: { receipt: "garbage" } }), /^advisory plan unavailable: host evidence unreadable$/m, "unreadable evidence");
    assert.match(run({ host: { formats: "garbage" } }), /^advisory plan unavailable: host evidence unreadable$/m, "evidence without the formats line");
    assert.equal(last(run({ host: { receipt: "garbage" } })), "restart full: advisory plan unavailable: host evidence unreadable");
    ran++;

    // What the deploy restarts: documentation, a comment and an identical tree restart nothing.
    const commented = "// why it is one\nexport default 1; // one\n";
    const bytes = (content) => ({ bytes: [[JOB, content]] });
    const noop = "restart noop: no thread has changed code to load";
    const decisions = [
        ["documentation", { files: { "fx-modules/alpha/module.md": "text\n" } }, noop],
        ["collection documentation and offline builder", { files: { "fx-modules/documentation.md": "text\n", "@boilerplate/tooling/build-frontend.sh": "exit 0\n" } }, noop],
        ["live test drivers", { files: { "@boilerplate/tooling/tests.sh": "exit 0\n", "@boilerplate/tooling/verify.sh": "exit 0\n", "@boilerplate/tooling/verify-restart.sh": "exit 0\n" } }, noop],
        ["identical tree", {}, noop],
        ["quick deploy entry point", { files: { "@boilerplate/tooling/quick-deploy.sh": "exit 0\n" } }, noop],
        ["release fixture", { files: { "@boilerplate/tooling/release-test-fixtures.mjs": "export default 1;\n" } }, noop],
        ["planner and worker", { files: { "@boilerplate/tooling/reload-plan.mjs": "export default 1;\n", [JOB]: "export default 3;\n" } }, "restart scoped: wave 1 worker"],
        [
            "no change with a pending activation",
            { host: { baseline: { "activation-pending": "pending" } } },
            "restart full: the host holds code that is not activated (activation-pending.json pending)",
        ],
        ["comments only", { files: { [JOB]: commented }, host: bytes(BASE[JOB]) }, noop],
        ["a comment without the deployed bytes", { files: { [JOB]: commented } }, "restart scoped: wave 1 worker"],
        ["bytes that are not the deployed file", { files: { [JOB]: commented }, host: bytes("export default 1;\n\n") }, "restart scoped: wave 1 worker"],
        ["code and a comment", { files: { [JOB]: commented.replace("1;", "2;") }, host: bytes(BASE[JOB]) }, "restart scoped: wave 1 worker"],
        [
            "a string that looks like a comment",
            { files: { [JOB]: 'export default "// a";\n' }, deployed: { [JOB]: 'export default "// b";\n' }, host: bytes('export default "// b";\n') },
            "restart scoped: wave 1 worker",
        ],
        [
            "a regular expression",
            { files: { [JOB]: "export default /a/g;\n" }, deployed: { [JOB]: "export default /a/i;\n" }, host: bytes("export default /a/i;\n") },
            "restart scoped: wave 1 worker",
        ],
        ["its own unproven import", { files: { [JOB]: "export default (spec) => import(spec);\n" } }, "restart scoped: wave 1 worker"],
        [
            "a changed package manifest",
            { files: { "fx-modules/alpha/package.json": "{}\n" } },
            "restart refused: changed: fx-modules/alpha/package.json; this deploy needs the full release",
        ],
    ];
    for (const [label, input, want] of decisions) {
        assert.equal(last(run(input)), want, label);
        ran++;
    }

    // Everything a thread restart cannot load, or the plan cannot judge, is a full restart that names the path.
    const full = [
        ["threads.mjs", { files: { "fx-modules/alpha/threads.mjs": "export default {};\n" } }, /alpha\/threads\.mjs/],
        ["listeners.mjs", { files: { "fx-modules/alpha/listeners.mjs": "export default {};\n" } }, /alpha\/listeners\.mjs/],
        ["the framework core", { files: { "@boilerplate/core/x.mjs": "export default 1;\n" } }, /@boilerplate\/core\/x\.mjs/],
        ["service control", { files: { "@boilerplate/tooling/service-control.mjs": "export default 1;\n" } }, /service-control\.mjs/],
        ["a file outside every collection", { files: { "config/x.json": "{}\n" } }, /config\/x\.json/],
        ["an undeclared directory", { files: { "fx-modules/alpha/widgets/x.mjs": "export default 1;\n" } }, /no loader or folder registry declares fx-modules\/alpha\/widgets\//],
        ["a removed file", { deployed: { "fx-modules/alpha/run@worker/gone.mjs": "export default 1;\n" } }, /removed fx-modules\/alpha\/run@worker\/gone\.mjs/],
    ];
    for (const [label, input, reason] of full) {
        const text = last(run(input));
        assert.match(text, /^restart full: /, label);
        assert.match(text, reason, label);
        ran++;
    }

    // A frontend file, nested or not: the builder, then only the thread that serves this build.
    const frontend = {
        "fx-loaders/fun/module.mjs": 'export default function () { this.loadTargetDirectories("fun"); }\n',
        "fx-loaders/vite/fun@builder/directories.mjs": "// @module-directory vue vue@* *.vue\nexport default () => [];\n",
        "fx-modules/site/login.vue/App.vue": "<template><div /></template>\n",
        "fx-modules/site/login.vue/parts/Deep.vue": "<template><div /></template>\n",
    };
    const serves = (build) => ({ lifecycle: "service", dependency: ["builder"], roles: { servers: { port: 8002, build } } });
    const threads = {
        ...REGISTRY.threads,
        builder: { lifecycle: "task", roles: { builder: {} } },
        login: serves("login"),
        admin: serves("admin"),
        hmr: { lifecycle: "manual", roles: {} },
    };
    const registry = "registry " + JSON.stringify({ dev: false, threads });
    for (const name of Object.keys(frontend).filter((file) => file.endsWith(".vue"))) {
        const text = run({ files: { ...frontend, [name]: "<template><p /></template>\n" }, deployed: frontend, host: { registry } });
        assert.equal(last(text), "restart scoped: wave 1 builder; wave 2 login", name + "\n" + text);
        ran++;
    }

    // A manual thread that loads a changed file is named, never restarted.
    const everywhere = run({ files: { "fx-modules/alpha/run/all.mjs": "export default 1;\n" }, host: { registry } });
    assert.match(everywhere, /^not restarted: hmr \(manual\): if one runs, it keeps its earlier code/m, everywhere);
    assert.doesNotMatch(last(everywhere), /hmr/, everywhere);
    ran++;

    // Concise summary groups unproven database formats by shared cause and keeps the compatibility warning.
    const dbSummary = summarizePlan({
        decision: "restart full: scoped rollout unproven: db:a/x: ...",
        contract: {
            action: "full",
            reasons: ["scoped rollout unproven: db:a/x: ..."],
            groups: [],
            refusals: [],
            advisory: [],
            formats: {
                collections: [
                    { id: "db:a/one", verdict: "unproven", via: "changed via @database-modules/datafields/datafields/3000.reference.mjs" },
                    { id: "db:a/two", verdict: "unproven", via: "changed via @database-modules/datafields/datafields/3000.reference.mjs" },
                    { id: "db:b/three", verdict: "unproven", via: "changed via D250-database-modules/coordination/module.mjs" },
                ],
            },
        },
        manual: ["vite-hmr"],
    });
    assert.match(dbSummary[0], /^plan: full restart — 3 unproven db format\(s\) \(2 via @database-modules\/datafields\/datafields\/3000\.reference\.mjs, 1 via D250-database-modules\/coordination\/module\.mjs\)$/);
    assert.match(dbSummary[1], /record compatibility is not proven, and a full restart does not prove it/);
    assert.match(dbSummary[2], /manual thread\(s\) not restarted: vite-hmr/);
    ran++;
} finally {
    fs.rmSync(scratch, { recursive: true, force: true });
}
assert.equal(ran, 55, "every case ran");
console.log("quick plan: " + ran + " cases passed");
