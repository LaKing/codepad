// @DOC Static against runtime, 3 of 3: a hook whose name is computed at run time reaches handlers of many modules, and the report names them as targets without a static edge (AC1, AC13).
/* global ß */
import assert from "node:assert/strict";
import { brief, coverageOf, frequencies, noteOf, nobodys, observed, observedOutside, reportOf } from "../harness/observed-run.mjs";

export const serial = "it changes the listener methods of this thread while its observation is open";

const THIS = "selftest-cli/selftest@worker/observation-dispatch@dev.mjs";

// Pitfall: the name must be in no expression of this file that the static graph can read, or it has an edge to each handler.
const NAME = ["cl", "info"].join("");
// @hook-dynamic(clinfo) the subject of this test is a hook name that no source line holds
const hook = () => ß.hooks[NAME];
// The inner test. With an argument every handler answers nothing, so the call reads and writes nothing.
const dispatch = async () => void (await hook()({ args: ["observation-dispatch"] }));

export default async function observationDispatch() {
    const outside = observedOutside();
    if (outside !== null) return outside;
    const inner = { module: "selftest-cli", name: "observation-dispatch-inner", file: "selftest@worker/observation-dispatch@dev.mjs", fn: dispatch, system: true };
    const { text, records } = await observed([inner]);
    const [record] = records;
    const handlers = hook()
        .active.map((fn) => fn.Hook())
        .map(({ collection, module, loader, file }) => [collection, module, loader, file].join("/"));
    const hooks = record.edges.filter(({ kind }) => kind === "hook");
    assert.deepEqual(hooks.map(({ target }) => target).sort(), [...handlers].sort(), "each handler of the hook is an edge of the test");
    assert.ok(
        hooks.every(({ name, sites }) => name === NAME && sites.length === 1 && sites[0].includes(THIS + ":")),
        "the call site is the line of the dispatch",
    );

    const report = await reportOf(text);
    const { observedWithoutStatic, summary } = report;
    if (observedWithoutStatic === null) return noteOf([frequencies(records), nobodys(report), coverageOf(report)]);
    const unseen = observedWithoutStatic.filter(({ site, kind }) => kind === "hook" && site.includes(THIS));
    assert.equal(unseen.length, handlers.length, "the static graph has no edge from a computed hook name in a selftest to its handlers");
    const modules = new Set(handlers.map((file) => file.split("/")[1]));
    return noteOf([
        frequencies(records),
        nobodys(report),
        "computed hook name: " + handlers.length + " handlers in " + modules.size + " modules observed, 0 in the static graph",
        "observed without a static edge " + summary.observedWithoutStatic + " of " + summary.calls + " calls",
        "a contract is needed at " + brief(unseen[0].site),
    ]);
}
