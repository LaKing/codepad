#!/usr/bin/env node
// @DOC Offline fixture tests for incremental selftest Milestones 01 (inventory & diff) and 02 (code dependency graph & impact).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadParser } from "./import-specifiers.mjs";
import { buildStaticInventory, serializeInventory } from "./selftest-inventory.mjs";
import { diffSnapshots, snapshotTree } from "./selftest-diff.mjs";
import { buildCodeGraph } from "./selftest-graph.mjs";
import { computeCodeImpact } from "./selftest-impact.mjs";

const SELF = fs.realpathSync(fileURLToPath(import.meta.url));
const parser = loadParser();
if (parser === null) {
    const res = spawnSync(process.execPath, ["--expose-internals", SELF], { stdio: "inherit" });
    process.exit(res.status ?? 1);
}

const REGISTRY = {
    dev: true,
    threads: {
        admin: { lifecycle: "service", roles: { servers: { build: "admin" } } },
        worker: { lifecycle: "service", roles: { servers: { build: "worker" } } },
    },
};

function writeFiles(root, map) {
    for (const [rel, content] of Object.entries(map)) {
        const full = path.join(root, rel);
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, content);
    }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "selftest-inc-01-02-"));
try {
    // --- Fixture 01: two threads, role filters, once, heavy, skipped, duplicate keys, symlink vs deployed copy, rename across modules ---
    const sharedFw = path.join(tmp, "shared-fw");
    writeFiles(sharedFw, {
        "@shared-modules/coreutil/fun/helper.mjs": "export default function helper() { return 1; }\n",
        "@shared-modules/coreutil/selftest@servers/once-test.mjs":
            'export const once = "run once on first server";\nexport default async function () { throw new Error("MUST NOT RUN"); }\n',
        "@shared-modules/coreutil/selftest@worker/heavy-test.mjs": 'export const heavy = "slow 60s";\nexport default async function () { throw new Error("MUST NOT RUN"); }\n',
        "@shared-modules/coreutil/selftest@worker/bench-test.mjs": 'export const benchmark = "perf";\nexport default async function () { throw new Error("MUST NOT RUN"); }\n',
    });

    const appLinked = path.join(tmp, "app-linked");
    const appCopied = path.join(tmp, "app-copied");
    const appFiles = {
        "deployment-scope.json": JSON.stringify({ applicationFiles: ["AppOne.mjs"] }),
        "app-modules/alpha/fun/local.mjs": "export default function local() { return 42; }\n",
        "app-modules/alpha/fun/useShared.mjs": "export default function () { return this.ingress(ß.module.provider).fun.compute(); }\n",
        "app-modules/alpha/selftest@worker/alpha-a.mjs": 'import { helperVal } from "../include/testHelper.mjs";\nexport default async function () { return helperVal; }\n',
        "app-modules/alpha/selftest@worker/alpha-b.mjs": "export default async function () { return 2; }\n",
        "app-modules/alpha/include/testHelper.mjs": "export const helperVal = 7;\n",
        "app-modules/beta/fun/independent.mjs": "export default function independent() { return 99; }\n",
        "app-modules/beta/selftest@worker/beta-only.mjs": "export default async function () { return 3; }\n",
        "app-modules/provider/fun/compute.mjs": "export default function compute() { return 10; }\n",
        "app-modules/provider/selftest@worker/provider-test.mjs": "export default async function () { return 4; }\n",
        "app-modules/gamma/fun/callAlpha.mjs": "export default function () { return this.ingress(ß.module.alpha).fun.useShared(); }\n",
        "app-modules/gamma/selftest@worker/gamma-test.mjs": "export default async function () { return 5; }\n",
        "app-modules/hooked/run/caller.mjs": "export default async function () { return await this.hooks.myHook(); }\n",
        "app-modules/hooked/selftest@worker/hooked-test.mjs": "export default async function () { return 6; }\n",
        "app-modules/subscriber/hooks/myHook.sub.mjs": "export default async function () { return 1; }\n",
        "app-modules/subscriber/selftest@worker/sub-test.mjs": "export default async function () { return 7; }\n",
        "app-modules/cycA/fun/a.mjs": "export default function () { return this.ingress(ß.module.cycB).fun.b(); }\n",
        "app-modules/cycA/selftest@worker/cycA-test.mjs": "export default async function () { return 8; }\n",
        "app-modules/cycB/fun/b.mjs": "export default function () { return this.ingress(ß.module.cycA).fun.a(); }\n",
        "app-modules/cycB/selftest@worker/cycB-test.mjs": "export default async function () { return 9; }\n",
        "app-modules/dyn/run/dispatch.mjs": "export default function (name) { return this.hooks[name](); }\n",
        "app-modules/dyn/selftest@worker/dyn-test.mjs": "export default async function () { return 10; }\n",
    };
    writeFiles(appLinked, appFiles);
    fs.symlinkSync(path.join(sharedFw, "@shared-modules"), path.join(appLinked, "@shared-modules"));

    writeFiles(appCopied, appFiles);
    fs.cpSync(path.join(sharedFw, "@shared-modules"), path.join(appCopied, "@shared-modules"), { recursive: true });

    // 1. Byte-for-byte deterministic inventory, zero test body execution, once/heavy/skipped metadata.
    const inv1 = buildStaticInventory({ root: appLinked, registry: REGISTRY, parser, options: { skipHeavy: true } });
    const inv2 = buildStaticInventory({ root: appLinked, registry: REGISTRY, parser, options: { skipHeavy: true } });
    assert.equal(serializeInventory(inv1), serializeInventory(inv2), "repeated JSON output must be byte-for-byte identical");
    assert.equal(inv1.application, "AppOne");
    assert.equal(inv1.complete, true);
    assert.equal(inv1.threads.admin.tests["coreutil/once-test"].once, "admin");
    assert.equal(inv1.threads.admin.tests["coreutil/once-test"].selected, true);
    assert.equal(inv1.threads.worker.tests["coreutil/once-test"].selected, false);
    assert.equal(inv1.threads.worker.tests["coreutil/heavy-test"].skipped, true);
    assert.equal(inv1.threads.worker.tests["coreutil/bench-test"].skipped, true);

    // 2. Symlink and deployed copy produce identical logical snapshot digests.
    const snapLinked = snapshotTree({ root: appLinked });
    const snapCopied = snapshotTree({ root: appCopied });
    assert.equal(snapLinked.digest, snapCopied.digest, "symlinked framework and deployed copy must produce identical logical digests");

    // 3. Duplicate key detection.
    const dupApp = path.join(tmp, "dup-app");
    writeFiles(dupApp, {
        "app-modules/dup/selftest/same.mjs": "export default async function () {}\n",
        "app-modules/dup/selftest@worker/same.mjs": "export default async function () {}\n",
    });
    const dupInv = buildStaticInventory({ root: dupApp, registry: REGISTRY, parser });
    assert.equal(dupInv.complete, false);
    assert.equal(dupInv.duplicateKeys.length, 1);
    assert.equal(dupInv.duplicateKeys[0].key, "dup/same");

    // 4. Rename across modules preserves oldOwner & newOwner; absent baseline returns conservative full scope.
    const snapBefore = snapshotTree({ root: appCopied });
    fs.renameSync(path.join(appCopied, "app-modules/beta/fun/independent.mjs"), path.join(appCopied, "app-modules/alpha/fun/moved.mjs"));
    const snapAfter = snapshotTree({ root: appCopied });
    const renameDiff = diffSnapshots({ baseline: snapBefore, candidate: snapAfter });
    assert.equal(renameDiff.summary.renamed, 1);
    assert.equal(renameDiff.changes[0].oldOwner.module, "beta");
    assert.equal(renameDiff.changes[0].newOwner.module, "alpha");
    const absentDiff = diffSnapshots({ baseline: null, candidate: snapAfter });
    assert.equal(absentDiff.conservativeScope, "full");
    assert.equal(absentDiff.uncertainties[0].code, "absent-baseline");

    // 5. A new file, a changed mode and a deletion keep their owners; a change without an owner and an incomplete or
    // foreign baseline widen the scope by name. A receipt names its application by its starter, lists dot files and has no
    // config/, so it never proves the prior configuration.
    writeFiles(appCopied, { "app-modules/gamma/fun/fresh.mjs": "export default () => 3;\n" });
    fs.chmodSync(path.join(appCopied, "app-modules/alpha/fun/local.mjs"), 0o755);
    fs.rmSync(path.join(appCopied, "app-modules/provider/fun/compute.mjs"));
    const ownedDiff = diffSnapshots({ baseline: snapAfter, candidate: snapshotTree({ root: appCopied }) });
    assert.deepEqual(
        ownedDiff.changes.map((c) => [c.kind, c.oldOwner?.module, c.newOwner?.module]),
        [
            ["mode-changed", "alpha", "alpha"],
            ["added", undefined, "gamma"],
            ["deleted", "provider", undefined],
        ],
    );
    assert.equal(ownedDiff.conservativeScope, "bounded");
    const widened = (baseline, files) => {
        const { conservativeScope, uncertainties } = diffSnapshots({ baseline, candidate: { ...snapAfter, files: { ...snapAfter.files, ...files } } });
        return [conservativeScope, ...uncertainties.map((u) => u.code)];
    };
    const file = { sha256: "0".repeat(64), mode: 0o644 };
    assert.deepEqual(widened(snapAfter, { "README.md": file, "app-modules/documentation.md": file }), ["bounded"]);
    assert.deepEqual(widened(snapAfter, { "loose.mjs": file, "app-modules/loose.mjs": file }), ["full", "unmapped-change", "unmapped-change"]);
    assert.deepEqual(widened({ ...snapAfter, warnings: ["unreadable file x"] }, {}), ["full", "incompatible-baseline"]);
    for (const unsafe of ["../x", "/x", ""]) assert.deepEqual(widened({ ...snapAfter, files: { [unsafe]: file } }, {}), ["full", "incompatible-baseline"]);
    const receipt = { schema: 1, rootFiles: ["AppOne.mjs", "run.sh"], files: { ...snapAfter.files, "app-modules/alpha/.gitignore": file } };
    assert.deepEqual(widened(receipt, {}), ["full", "unknown-prior-config"]);
    assert.deepEqual(widened({ ...receipt, files: { ...receipt.files, "config/app.json": file } }, { "config/app.json": file }), ["none"]);
    assert.deepEqual(widened({ ...receipt, rootFiles: ["AppTwo.mjs"] }, {}), ["full", "incompatible-baseline", "unknown-prior-config"]);

    // 6. Two applications that link the same framework file keep their own registrations of it.
    const appTwo = path.join(tmp, "app-two");
    writeFiles(appTwo, { "deployment-scope.json": JSON.stringify({ applicationFiles: ["AppTwo.mjs"] }) });
    fs.symlinkSync(path.join(sharedFw, "@shared-modules"), path.join(appTwo, "@shared-modules"));
    const otherRegistry = { dev: true, threads: { shop: { lifecycle: "service", roles: { servers: {} } } } };
    const sharedTwo = buildStaticInventory({ root: appTwo, registry: otherRegistry, parser }).threads.shop.tests["coreutil/once-test"];
    const sharedOne = inv1.threads.admin.tests["coreutil/once-test"];
    assert.equal(sharedOne.source, sharedTwo.source);
    assert.deepEqual([sharedOne.application, sharedOne.once, sharedTwo.application, sharedTwo.once], ["AppOne", "admin", "AppTwo", "shop"]);

    // --- Fixture 02: Code dependency graph & impact ---
    const graph = buildCodeGraph({ root: appLinked, parser, registry: REGISTRY });
    const invFull = buildStaticInventory({ root: appLinked, registry: REGISTRY, parser, options: { benchmarks: true } });
    const runImpact = (changes) =>
        computeCodeImpact({
            diff: { conservativeScope: changes.length ? "bounded" : "none", uncertainties: [], changes },
            inventory: invFull,
            candidateGraph: graph,
        });

    // 2a. Local edit in independent module `beta` on same thread (`worker`) does NOT select `alpha` or `gamma`.
    const betaImp = runImpact([{ kind: "modified", path: "app-modules/beta/fun/independent.mjs", oldPath: "app-modules/beta/fun/independent.mjs" }]);
    assert.deepEqual(
        betaImp.selected.map((s) => s.key),
        ["beta/beta-only"],
    );

    // 2b. Shared provider edit propagates transitively: provider -> alpha -> gamma (NOT beta).
    const provImp = runImpact([{ kind: "modified", path: "app-modules/provider/fun/compute.mjs", oldPath: "app-modules/provider/fun/compute.mjs" }]);
    const provKeys = provImp.selected.map((s) => s.key);
    assert.ok(provKeys.includes("provider/provider-test"));
    assert.ok(provKeys.includes("alpha/alpha-a"));
    assert.ok(provKeys.includes("gamma/gamma-test"));
    assert.ok(!provKeys.includes("beta/beta-only"), "independent module beta must stay excluded");

    // 2c. Hook modification reaches hook caller (`hooked`) AND dynamic hook dispatcher (`dyn`).
    const hookImp = runImpact([{ kind: "modified", path: "app-modules/subscriber/hooks/myHook.sub.mjs", oldPath: "app-modules/subscriber/hooks/myHook.sub.mjs" }]);
    const hookKeys = hookImp.selected.map((s) => s.key);
    assert.ok(hookKeys.includes("subscriber/sub-test"));
    assert.ok(hookKeys.includes("hooked/hooked-test"));
    assert.ok(hookKeys.includes("dyn/dyn-test"), "open dynamic hook dispatch must be widened safely");

    // 2d. Cycle terminates deterministically and selects both cyclic modules.
    const cycImp = runImpact([{ kind: "modified", path: "app-modules/cycA/fun/a.mjs", oldPath: "app-modules/cycA/fun/a.mjs" }]);
    assert.deepEqual(
        cycImp.selected.map((s) => s.key),
        ["cycA/cycA-test", "cycB/cycB-test"],
    );

    // 2e. Test-only edit selects ONLY that test; test-helper edit selects ONLY its importing test.
    const testOnly = runImpact([{ kind: "modified", path: "app-modules/alpha/selftest@worker/alpha-b.mjs", oldPath: "app-modules/alpha/selftest@worker/alpha-b.mjs" }]);
    assert.deepEqual(
        testOnly.selected.map((s) => s.key),
        ["alpha/alpha-b"],
    );
    const helperOnly = runImpact([{ kind: "modified", path: "app-modules/alpha/include/testHelper.mjs", oldPath: "app-modules/alpha/include/testHelper.mjs" }]);
    assert.deepEqual(
        helperOnly.selected.map((s) => s.key),
        ["alpha/alpha-a"],
    );

    // 2f. Core/loader change escalates to full with explicit reason.
    const coreImp = runImpact([{ kind: "modified", path: "@boilerplate/core/module-manager.mjs", oldPath: "@boilerplate/core/module-manager.mjs" }]);
    assert.equal(coreImp.mode, "full");
    assert.equal(coreImp.fallbacks[0].code, "core-or-runner");

    process.stdout.write("test-selftest-inventory-graph OK\n");
} finally {
    fs.rmSync(tmp, { recursive: true, force: true });
}
