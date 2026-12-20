// @DOC Check contract cache reuse, source and parser invalidation, recovery and read-only planning.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadParser } from "./import-specifiers.mjs";
import { buildInventory } from "./contract-inventory.mjs";

const parent = path.resolve("runtime/temporary");
fs.mkdirSync(parent, { recursive: true });
const root = fs.mkdtempSync(path.join(parent, "contract-cache-"));
const cacheFile = path.join(root, "cache");
const source = path.join(root, "fx-modules/alpha/run");
const original = loadParser();
let calls = 0;
const parser = {
    ...original,
    parse(...args) {
        calls++;
        return original.parse(...args);
    },
};

function scan(writeCache, count) {
    calls = 0;
    const result = buildInventory({ root, parser, cacheFile, writeCache });
    assert.deepEqual(result.failures, []);
    assert.equal(calls, count);
    return result.info;
}

try {
    fs.mkdirSync(source, { recursive: true });
    const first = path.join(source, "first.mjs");
    const second = path.join(source, "second.mjs");
    fs.writeFileSync(first, 'export default () => ß.broadcast("one", 1);');
    fs.writeFileSync(second, "export default 2;");
    const initial = scan(false, 2);
    assert.equal(fs.existsSync(cacheFile), false);
    assert.deepEqual(scan(true, 2), initial);
    const saved = fs.readFileSync(cacheFile);
    assert.deepEqual(scan(false, 0), initial);
    fs.writeFileSync(first, 'export default () => ß.broadcast("two", 1);');
    const changed = scan(false, 1);
    assert.notDeepEqual(changed, initial);
    assert.deepEqual(fs.readFileSync(cacheFile), saved);
    assert.deepEqual(scan(true, 1), changed);
    fs.renameSync(second, path.join(source, "third.mjs"));
    const renamed = scan(true, 1);
    assert.equal(renamed.has("fx-modules/alpha/run/second.mjs"), false);
    assert.deepEqual(scan(false, 0), renamed);
    parser.identity = () => [first];
    assert.deepEqual(scan(false, 2), renamed);
    parser.identity = original.identity;
    saved[42] ^= 1;
    fs.writeFileSync(cacheFile, saved);
    assert.deepEqual(scan(true, 2), renamed);
    assert.deepEqual(scan(false, 0), renamed);
    process.stdout.write("Contract cache checks passed\n");
} finally {
    fs.rmSync(root, { recursive: true, force: true });
}
