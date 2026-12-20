// @DOC Runner note contract: a test returning ß.selftest.note(text) passes with `note` on its report entry; a plain { note } object does not
import assert from "node:assert/strict";

export default async function () {
    const registry = ß.selftest.isolated();
    const long = "x".repeat(800);
    registry.register({ module: "n", name: "marker", file: "fixture", fn: async () => ß.selftest.note("  size 1234 KB  ") });
    registry.register({ module: "n", name: "long", file: "fixture", fn: async () => registry.note(long) });
    registry.register({ module: "n", name: "plain", file: "fixture", fn: async () => ({ note: "not a marker" }) });
    const thrown = async () => {
        ß.selftest.note("ignored");
        throw new Error("boom");
    };
    registry.register({ module: "n", name: "thrown", file: "fixture", fn: thrown });
    const results = await registry.run({});
    const by = Object.fromEntries(results.map((r) => [r.test, r]));

    assert.equal(by["n/marker"].pass, true);
    assert.equal(by["n/marker"].note, "size 1234 KB");
    assert.equal(by["n/long"].note.length, 500, "a note is bounded");
    assert.equal(by["n/plain"].pass, true);
    assert.equal("note" in by["n/plain"], false, "only the runner-owned marker carries a note");
    assert.equal(by["n/thrown"].pass, false);
    assert.equal("note" in by["n/thrown"], false, "a created but unreturned marker changes nothing");
    assert.throws(() => ß.selftest.note("  "), TypeError);
}
