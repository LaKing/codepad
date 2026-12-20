// @DOC Offline fixtures of the mixed-version rollout: each change set gets the asserted action, reasons and waves, and the gate refuses what rollout refuses.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadParser } from "./import-specifiers.mjs";
import { changeSet, rollout, formatRollout } from "./contract-plan.mjs";

if (loadParser() === null && !process.execArgv.includes("--expose-internals")) {
    const child = spawnSync(process.execPath, ["--expose-internals", ...process.argv.slice(1)], { stdio: "inherit" });
    process.exit(child.status ?? 1);
}
const parser = loadParser();
const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), "contract-plan.mjs");

const HANDLER = "fx-modules/alpha/rpc/lookup@worker.mjs";
const CALLER = "fx-modules/beta/run@servers/ask.mjs";
const FOX = "fx-modules/beta/run@fox/ask.mjs";
const EMITTER = "fx-modules/alpha/run@worker/announce.mjs";
const SERVER = "fx-modules/gamma/admin.channel/Panel.mjs";
const CLIENT = "fx-modules/gamma/admin.vue/Panel.vue";
const fn = (body) => "export default function () {\n    " + body + "\n}\n";
const BASE = {
    "fx-loaders/runner/module.mjs": fn('this.loadTargetDirectories("rpc");\n    this.loadTargetDirectories("run");\n    this.loadTargetDirectories("hooks");'),
    "fx-loaders/channels/module@servers.mjs": "// @module-directory channel *.channel channel@*\nexport default 1;\n",
    "fx-loaders/vite/module@builder.mjs": "// @module-directory vue vue@* *.vue\nexport default 1;\n",
    "fx-modules/alpha/module@worker.mjs": fn("return { helper: 1 };"),
    "fx-modules/alpha/ß.tool.mjs": "export default 1;\n",
    [HANDLER]: fn("return ß.tool + this.helper;"),
    [CALLER]: fn("return this.ingress(ß.module.alpha).rpc.lookup.worker();"),
    [FOX]: fn("return this.ingress(ß.module.alpha).rpc.lookup.worker(1);"),
    [EMITTER]: fn('ß.broadcast("alpha:changed", 1);'),
    "fx-modules/beta/module@admin.mjs": fn('ß.on("alpha:changed", () => 1);'),
    [SERVER]: fn("return 1;"),
    [CLIENT]: "<template><div /></template>\n",
};
const v2 = (name, before = "") => before + BASE[name] + "// v2\n";
const registry = (dev) => ({
    dev,
    threads: {
        worker: { lifecycle: "service", roles: {} },
        admin: { lifecycle: "service", roles: { servers: { port: 8001, build: "admin" } }, dependency: ["worker", "builder"] },
        builder: { lifecycle: dev ? "service" : "task", roles: { builder: {} } },
        fox: { lifecycle: "service", roles: {} },
        mcp: { lifecycle: "service", roles: {} },
    },
});
const sha256 = (text) => crypto.createHash("sha256").update(text).digest("hex");
const filesOf = (tree) => Object.fromEntries(Object.entries(tree).map(([name, text]) => [name, { sha256: sha256(text), mode: 420 }]));

const scratchRoot = path.resolve("runtime/temporary");
fs.mkdirSync(scratchRoot, { recursive: true });
const scratch = fs.mkdtempSync(path.join(scratchRoot, "contract-plan-test-"));
let serial = 0;

// The deployed tree is BASE and `same`; the candidate is that tree with `files` laid over it (null removes).
function run({ files = {}, same = {}, dev = false, viteServe, withRegistry = true }) {
    const root = path.join(scratch, "case-" + serial++);
    const tree = Object.fromEntries(Object.entries({ ...BASE, ...same, ...files }).filter(([, text]) => text !== null));
    for (const [name, text] of Object.entries(tree)) {
        fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
        fs.writeFileSync(path.join(root, name), text);
    }
    const candidateFiles = filesOf(tree);
    const deployedFiles = filesOf({ ...BASE, ...same });
    const r = rollout({
        root,
        parser,
        changes: changeSet(candidateFiles, deployedFiles),
        deployedFiles,
        candidateFiles,
        registry: withRegistry ? { ...registry(dev), viteServe } : null,
    });
    return { ...r, root, text: formatRollout(r).join("\n"), candidateFiles, deployedFiles };
}
const contract = (r, id) => r.contracts.find((c) => c.id === id);
const groups = (r) => r.groups.map((g) => g.threads.join("+")).sort();
function expect(r, action, label) {
    assert.equal(r.action, action, label + "\n" + r.text);
    assert.match(r.text, new RegExp("^rollout " + action, "m"), label);
    ran++;
}
const report = [];
const record = (label, r) =>
    report.push(
        label + ": " + r.action + " waves=" + JSON.stringify(r.waves) + " groups=" + JSON.stringify(groups(r)) + " reasons=" + JSON.stringify(r.reasons.concat(r.refusals)),
    );

let ran = 0;
try {
    // 1: the reply changed, the caller did not: no ordering. Every thread reloads the rpc routing table (reload-plan's rule).
    let r = run({ files: { [HANDLER]: v2(HANDLER) } });
    expect(r, "mixed-wave", "1 rpc reply");
    assert.deepEqual(r.waves, [["fox", "mcp", "worker"], ["builder"], ["admin"]], r.text);
    assert.match(r.text, /handler fx-modules\/alpha\/rpc\/lookup@worker\.mjs:1 \[worker\] changed/, r.text);
    assert.deepEqual(r.edges, [], r.text);
    assert.match(r.text, /caller fx-modules\/beta\/run@servers\/ask\.mjs:2 \[admin\] unchanged/, r.text);
    assert.match(r.text, /one side changed \(handler\)/, r.text);
    record("1", r);

    // 2: an IPC event changed at its emitter; the listener stays.
    r = run({ files: { [EMITTER]: v2(EMITTER) } });
    expect(r, "mixed-wave", "2 ipc event");
    assert.deepEqual(r.waves, [["worker"]], r.text);
    assert.match(r.text, /listener fx-modules\/beta\/module@admin\.mjs:2 \[admin\] unchanged/, r.text);
    assert.match(r.text, /^rollout transition ipc: /m);
    record("2", r);

    // 3: client and server of one channel changed together.
    r = run({ files: { [SERVER]: v2(SERVER), [CLIENT]: v2(CLIENT) } });
    expect(r, "coordinated", "3 frontend coupled");
    assert.deepEqual(groups(r), ["admin+builder"], r.text);
    assert.deepEqual(r.waves, [["builder"], ["admin"]], r.text);
    assert.match(r.text, /^rollout transition clients admin: open tabs keep the old bundle/m);
    record("3", r);
    r = run({ files: { [SERVER]: v2(SERVER), [CLIENT]: v2(CLIENT) }, dev: true });
    expect(r, "full", "3 dev");
    assert.match(r.reasons.join("\n"), /channel:gamma\/Panel: the Vite dev server serves the changed client/, r.text);
    record("3-dev", r);

    // 4: both sides changed with handler-first evidence for the deployed fingerprint.
    const fp = run({ files: { [HANDLER]: v2(HANDLER), [FOX]: v2(FOX) } });
    const deployedFp = contract(fp, "rpc:alpha/lookup").fingerprint.deployed;
    r = run({ files: { [HANDLER]: v2(HANDLER, "// @contract-compat rpc:alpha/lookup handler-first from=" + deployedFp + "\n"), [FOX]: v2(FOX) } });
    expect(r, "mixed-wave", "4 supported");
    assert.deepEqual(r.waves, [["mcp", "worker"], ["fox"], ["builder"], ["admin"]], r.text);
    assert.deepEqual(r.edges, [["fox", "worker"]], r.text);
    record("4", r);
    r = run({ files: { [HANDLER]: v2(HANDLER, "// @contract-compat rpc:alpha/lookup handler-first from=000000000000\n"), [FOX]: v2(FOX) } });
    expect(r, "coordinated", "4 stale");
    assert.match(r.text, /stale evidence fx-modules\/alpha\/rpc\/lookup@worker\.mjs:1: from=000000000000/, r.text);
    assert.deepEqual(groups(r), ["fox+worker"], r.text);
    record("4-stale", r);

    // 5: both sides changed without evidence; an unresolved site is full until a tag declares it.
    r = fp;
    expect(r, "coordinated", "5 overlap");
    assert.deepEqual(groups(r), ["fox+worker"], r.text);
    record("5", r);
    const computed = fn("const name = 'lookup';\n    return this.ingress(ß.module.alpha).rpc[name].worker();");
    r = run({ files: { [HANDLER]: v2(HANDLER), [FOX]: computed } });
    expect(r, "full", "5 unresolved");
    assert.match(r.reasons.join("\n"), /unresolved rpc fx-modules\/beta\/run@fox\/ask\.mjs:3/, r.text);
    record("5-unresolved", r);
    r = run({ files: { [HANDLER]: v2(HANDLER), [FOX]: computed.replace("    return", "    // @contract rpc:alpha/lookup caller\n    return") } });
    expect(r, "coordinated", "5 declared");
    record("5-declared", r);

    // 6: the handler is renamed while the callers stay: refuse, and the gate refuses the same.
    const rename = { [HANDLER]: null, "fx-modules/alpha/rpc/find@worker.mjs": BASE[HANDLER] };
    r = run({ files: rename });
    expect(r, "refuse", "6 rename");
    assert.match(r.text, /^contract refusal: rpc:alpha\/lookup: caller fx-modules\/beta\/run@servers\/ask\.mjs:2 has no handler in the candidate$/m);
    record("6", r);
    fs.writeFileSync(path.join(scratch, "candidate.json"), JSON.stringify({ files: r.candidateFiles }));
    fs.writeFileSync(path.join(scratch, "deployed.json"), JSON.stringify({ files: r.deployedFiles }));
    const gate = (deployed) =>
        spawnSync(process.execPath, ["--expose-internals", CLI, "gate", "--image", r.root, "--candidate", path.join(scratch, "candidate.json"), "--deployed", deployed], {
            encoding: "utf8",
        });
    let g = gate(path.join(scratch, "deployed.json"));
    assert.equal(g.status, 1, g.stdout + g.stderr);
    assert.match(g.stdout, /^contract refusal: rpc:alpha\/lookup: caller fx-modules\/beta\/run@servers\/ask\.mjs:2 has no handler in the candidate$/m);
    ran++;
    report.push("6-gate: exit " + g.status + " " + JSON.stringify(g.stdout.trim().split("\n")));
    r = run({ files: { [SERVER]: v2(SERVER, "// @contract-external channel:gamma/Panel required kiosk\n") } });
    expect(r, "refuse", "6 external");
    assert.match(r.text, /contract refusal: channel:gamma\/Panel: required external clients \(kiosk/, r.text);
    record("6-external", r);
    r = run({
        files: {
            ...rename,
            [CALLER]: fn("return this.ingress(ß.module.alpha).rpc.lookup?.worker?.();"),
            [FOX]: fn("return this.ingress(ß.module.alpha).rpc.lookup?.worker?.(1);"),
        },
    });
    expect(r, "full", "6 optional control");
    assert.equal(r.refusals.length, 0);
    record("6-optional", r);
    g = spawnSync(process.execPath, ["--expose-internals", CLI, "gate", "--image", r.root, "--deployed", "missing"], { encoding: "utf8" });
    assert.equal(g.status, 0, g.stdout + g.stderr);
    ran++;
    // A caller that targets a thread without a handler: only rollout sees it (the gate has no registry), so it is advisory.
    r = run({ files: { [FOX]: fn("return this.ingress(ß.module.alpha).rpc.lookup.fox(1);") } });
    expect(r, "full", "6 targeted thread");
    assert.equal(r.refusals.length, 0, r.text);
    assert.match(
        r.text,
        /^contract advisory refusal \(the gate does not check it; the quick deploy does not stop\): rpc:alpha\/lookup: caller fx-modules\/beta\/run@fox\/ask\.mjs:2 targets thread fox, which loads no handler$/m,
    );
    record("6-targeted", r);
    fs.writeFileSync(path.join(scratch, "candidate.json"), JSON.stringify({ files: r.candidateFiles }));
    g = gate(path.join(scratch, "deployed.json"));
    assert.equal(g.status, 0, g.stdout + g.stderr);
    ran++;

    // 7: context the import graph does not show.
    r = run({ files: { "fx-modules/alpha/module@worker.mjs": v2("fx-modules/alpha/module@worker.mjs"), [FOX]: v2(FOX) } });
    expect(r, "coordinated", "7a entry member");
    assert.match(r.text, /handler fx-modules\/alpha\/rpc\/lookup@worker\.mjs:1 \[worker\] changed \(fx-modules\/alpha\/module@worker\.mjs\)/, r.text);
    assert.deepEqual(groups(r), ["fox+worker"], r.text);
    record("7a", r);
    const HOOK = "fx-modules/alpha/hooks@worker/x.mjs";
    r = run({ files: { [HOOK]: fn("return 1;"), [FOX]: v2(FOX) } });
    expect(r, "coordinated", "7b unattributed");
    assert.match(r.text, /^contract unattributed fx-modules\/alpha\/hooks@worker\/x\.mjs \[worker\]/m);
    assert.match(
        r.text,
        /handler fx-modules\/alpha\/rpc\/lookup@worker\.mjs:1 \[worker\] changed \(possibly changed via unattributed fx-modules\/alpha\/hooks@worker\/x\.mjs\)/,
        r.text,
    );
    record("7b", r);
    r = run({ files: { "fx-modules/delta/hooks@mcp/y.mjs": fn("return 1;") } });
    expect(r, "mixed-wave", "7c control");
    assert.match(r.text, /^contract unattributed fx-modules\/delta\/hooks@mcp\/y\.mjs \[mcp\]/m);
    assert.deepEqual(r.waves, [["mcp"]], r.text);
    record("7c", r);
    r = run({ files: { "fx-modules/alpha/ß.tool.mjs": "export default 2;\n" } });
    expect(r, "mixed-wave", "7d publisher");
    assert.match(r.text, /handler fx-modules\/alpha\/rpc\/lookup@worker\.mjs:1 \[worker\] changed \(fx-modules\/alpha\/ß\.tool\.mjs\)/, r.text);
    record("7d", r);
    // 7e (auditor-1.P7): a shared component no .vue closure reaches marks the client sites of its builds.
    r = run({ files: { "fx-modules/gamma/vue/Shared.vue": "<template><span /></template>\n", [SERVER]: v2(SERVER) } });
    expect(r, "coordinated", "7e shared component");
    assert.match(
        r.text,
        /client fx-modules\/gamma\/admin\.vue\/Panel\.vue:1 \[admin,builder\] changed \(possibly changed via unattributed fx-modules\/gamma\/vue\/Shared\.vue \(frontend build admin\)\)/,
        r.text,
    );
    assert.deepEqual(groups(r), ["admin+builder"], r.text);
    record("7e", r);

    // 8: what a quick deploy may run in waves. Both sides on one thread need no coordination, a second thread does.
    const SELF = "fx-modules/alpha/run@worker/self.mjs";
    const asks = fn("return this.rpc.lookup.worker();");
    r = run({ same: { [SELF]: asks }, files: { [HANDLER]: v2(HANDLER), [SELF]: asks + "// v2\n" } });
    expect(r, "mixed-wave", "8a one thread");
    assert.match(r.text, /both sides changed on one restarted thread at most/, r.text);
    r = run({ same: { [SELF]: asks }, files: { [HANDLER]: v2(HANDLER), [SELF]: asks + "// v2\n", [FOX]: v2(FOX) } });
    expect(r, "coordinated", "8a two threads");
    assert.deepEqual(groups(r), ["fox+worker"], r.text);
    // A file imported by another thread's file restarts that thread too.
    const LIB = "fx-modules/beta/run@worker/lib.mjs";
    const same = { [LIB]: "export default 1;\n", "fx-modules/beta/run@mcp/use.mjs": 'import lib from "../run@worker/lib.mjs";\nexport default lib;\n' };
    r = run({ same, files: { [LIB]: "export default 2;\n" } });
    expect(r, "mixed-wave", "8b importer");
    assert.deepEqual(r.waves, [["mcp", "worker"]], r.text);
    // A participant in the core is full when it changed, and no reason while it did not.
    const CORE = "@boilerplate/core/ask.mjs";
    const core = { [CORE]: fn('ß.on("alpha:changed", () => 2);') };
    r = run({ same: core, files: { [EMITTER]: v2(EMITTER) } });
    expect(r, "mixed-wave", "8c core unchanged");
    r = run({ same: core, files: { [CORE]: core[CORE] + "// v2\n" } });
    expect(r, "full", "8c core changed");
    assert.match(r.text, /a changed participant runs on the master or in every thread's core \(@boilerplate\/core\/ask\.mjs:2\)/, r.text);
    // The development builder serves the synced tree only with its Vite server on; an unknown answer counts as on.
    for (const [viteServe, action] of [
        [false, "mixed-wave"],
        [true, "full"],
        [undefined, "full"],
    ])
        expect(run({ files: { [CLIENT]: v2(CLIENT) }, dev: true, viteServe }), action, "8d " + viteServe);

    // Without a thread registry only refusals are decided.
    r = run({ files: { [HANDLER]: v2(HANDLER) }, withRegistry: false });
    expect(r, "unknown", "no registry");
} finally {
    fs.rmSync(scratch, { recursive: true, force: true });
}
assert.equal(ran, 30);
process.stdout.write(report.join("\n") + "\ntest-contract-plan: " + ran + " cases passed\n");
