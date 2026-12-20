// @DOC Exercise the sealed module relations with the real module manager, in an isolated process with an empty scratch directory as argv[2].
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import manager from "../core/module-manager.mjs";

const root = path.resolve(process.argv[2]);
const crash = process.argv[3]; // the child case: an absent target before the seal ends the process
if (crash === undefined) {
    assert.deepEqual(readdirSync(root), []);
    for (const name of ["user", "declared", "other"]) mkdirSync(path.join(root, "@trial-modules", name), { recursive: true });
    writeFileSync(path.join(root, "@trial-modules/user/module.mjs"), "export default function () {\n    this.impose(this.ingress(ß.module.declared));\n}\n");
}

const errors = [];
const err = (...args) => (errors.push(args.join(" ")), new Error(args.join(" ")));
const thread = Object.assign(() => ({ roles: {} }), { persona: () => null, fileSuffixApplies: () => true });
globalThis.ß = { CWD: root, thread, THREAD: "worker", getLoggers: () => ({}), err, error: err, isObject: (i) => Object.prototype.toString.call(i) === "[object Object]", faultListeners: { register() {} } };

const mm = manager({ THREAD: "worker" });
await (await mm.loadRepositories([root])).loadCollectionsBySuffix("modules");
const hook = mm.getModuleContextForResource("user", "hooks/late.mjs");
const relations = () => mm.listRelations().map((fn) => fn.name);
const has = (end) => relations().some((name) => name.endsWith(end));
if (crash !== undefined) hook.ingress("absent");

// Before the seal: every value is recorded, a plain one by its ß name or its type; never a TypeError.
const plain = { register() {} };
assert.equal(hook.impose(plain), plain);
assert.equal(hook.impose(ß.faultListeners), ß.faultListeners);
assert.ok(has(" <- [object Object]") && has(" <- ß.faultListeners") && has("/declared"));

// A test and an operator reach every module and record nothing, before the seal and after it.
const before = relations();
const selftest = mm.getModuleContextForResource("user", "selftest/look.mjs", { role: "test" });
const operator = mm.getModuleContextForResource("user", "hooks/clicmd.eval.mjs", { role: "operator" });
const looks = () => {
    assert.equal(selftest.ingress.ontest.extra(ß.module.other).module, "other");
    assert.equal(selftest.ingress.ontest.declared(ß.module.declared).module, "declared");
    assert.equal(selftest.ingress(ß.module.declared).module, "declared");
    assert.equal(selftest.impose(plain), plain);
    assert.equal(operator.ingress(ß.module.other).module, "other");
};
looks();
assert.deepEqual(relations(), before);

mm.sealRelations();
looks();

// The relation belongs to the module: a file that did not run during boot uses it, and nothing is recorded again.
assert.equal(hook.ingress(ß.module.declared).module, "declared");
assert.equal(hook.ingress(ß.module.user).module, "user");
assert.equal(hook.impose(plain), plain);
assert.deepEqual(errors, []);

assert.throws(() => hook.ingress(ß.module.other), /user\/hooks\/late\.mjs reaches other, which user did not reach during boot/);
assert.throws(() => hook.ingress.other, /did not reach during boot/);
assert.throws(() => hook.ingress("absent"), /unknown module "absent" requested by .*hooks\/late\.mjs/);
assert.throws(() => selftest.ingress.ontest.extra("absent"), /unknown module/);
assert.throws(() => selftest.ingress.ontest.declared(ß.module.other), /did not reach during boot; use ingress\.ontest\.extra/);
assert.throws(() => selftest.ingress(ß.module.other), /did not reach during boot/);
assert.throws(() => hook.ingress.ontest, /ingress\.ontest is for selftests/);
assert.equal(hook.ingress.absent, undefined);
assert.throws(() => hook.impose(undefined), /an undefined value in .*hooks\/late\.mjs/);
assert.equal(errors.length, 8, "every refusal is logged");
assert.deepEqual(relations(), before);

const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url), root, "crash"], { encoding: "utf8" });
assert.equal(child.status, 108, "before the seal an absent target stops the thread: " + child.stderr);
console.log("relation-seal checks passed");
