// @DOC Regression: the namespace map prints fun/run/store/commands/rpc entries in their callable forms (own module + cross-module) with named exports and scope, never as a closed ß.<kind>.<module>.<name>.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import { loaderLine, moduleRef, namedExports } from "../include/loaderEntry.mjs";

const CLOSED = /ß\.(fun|run|store|commands|rpc)\.[\w$-]/;
// The ß.devlog line as @system-modules/tester@dev/selftest@worker/no-shipped-devlog.mjs reads it; change both together.
const DEVLOG_LINE = /^- `ß\.devlog` — ([^\s—]+) —/m;
// The file column of any map line: the first " — " segment that is a path. Exports and scope hold no slash-only token.
const FILE_COLUMN = /^- .*? — (\S*\/\S*)(?: — (.*))?$/;

function unitChecks(parse) {
    const src =
        'import x from "y";\nexport function a() {}\nexport async function b() {}\nexport const c = 1, d = 2;\nexport class E {}\n' +
        'const f = 1;\nexport { f, f as g };\nexport { h } from "z";\nexport * from "w";\nexport default function () {}\n';
    assert.deepEqual(namedExports(src, parse), ["*", "E", "a", "b", "c", "d", "f", "g", "h"], "every named export form, default left out");
    assert.deepEqual(namedExports("export default 1;", parse), [], "a default-only file has no named exports");
    assert.equal(namedExports("export function (", parse), null, "an unparsable file answers null, not an empty list");
    // Parses only as a module: pins the sourceType option the raw ß.acorn parse does not default to.
    assert.deepEqual(namedExports('import a from "b";\nexport const x = a;', parse), ["x"]);

    assert.equal(moduleRef("documentation"), "ß.module.documentation");
    assert.equal(moduleRef("document-id"), 'ß.module["document-id"]');

    const base = { kind: "store", module: "document-id", item: "Counters", file: "@m/document-id/store/Counters.mjs", doc: "" };
    assert.equal(
        loaderLine({ ...base, exports: ["get", "set"], scope: "worker", doc: "Doc." }),
        '- `this.store.Counters` · `this.ingress(ß.module["document-id"]).store.Counters` (worker) — exports: `get`, `set` — @m/document-id/store/Counters.mjs — Doc.',
    );
    assert.equal(
        loaderLine({ ...base, exports: [], scope: "" }),
        '- `this.store.Counters` · `this.ingress(ß.module["document-id"]).store.Counters` — @m/document-id/store/Counters.mjs',
    );
    assert.match(loaderLine({ ...base, exports: null, scope: "" }), / — exports: \(unparsed\) — /);
}

async function frameworkPrefixes() {
    const text = await fs.readFile(path.join(ß.CWD, "@boilerplate/tooling/framework-collections.txt"), "utf8");
    const names = text
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith("#"));
    return new Set(["@boilerplate", ...names]);
}

export default async function () {
    unitChecks(ß.acorn.parse());

    const { md } = await this.run.generateNamespaceMap({});
    const lines = md.split("\n");
    const firstHeading = lines.findIndex((l) => l.startsWith("## "));
    const legend = lines.slice(0, firstHeading).join("\n");
    assert.doesNotMatch(legend, CLOSED, "the legend names no closed ß.<kind>.<name>");
    for (const h of lines.filter((l) => l.startsWith("## "))) assert.doesNotMatch(h, CLOSED, "heading names a closed root: " + h);

    // Name columns of the five callable sections: both forms, built from the module and item in the file path.
    const framework = await frameworkPrefixes();
    let kind = null;
    let checked = 0;
    let applicationClosed = 0;
    for (const line of lines.slice(firstHeading)) {
        if (line.startsWith("## ")) kind = (line.match(/\(`(fun|run|store|commands|rpc)\/`/) || [])[1] ?? null;
        if (!line.startsWith("- ")) continue;
        const file = line.match(FILE_COLUMN);
        if (kind) {
            assert.ok(file, "a " + kind + " line without a file column: " + line);
            const [, module, , base] = file[1].split("/");
            const item = base.replace(/\.mjs$/, "").replace(/@.*$/, "");
            const nameColumn = line.split(" — ")[0];
            const expected = "- `this." + kind + "." + item + "` · `this.ingress(" + moduleRef(module) + ")." + kind + "." + item + "`";
            assert.ok(nameColumn === expected || nameColumn.startsWith(expected + " ("), "not the callable forms: " + line);
            assert.doesNotMatch(nameColumn, CLOSED, line);
            checked++;
        }
        // Description column: framework @DOC text must not teach a closed name; an application's own wording is reported only.
        const doc = file?.[2] ?? "";
        if (!CLOSED.test(doc)) continue;
        if (framework.has(file[1].split("/")[0])) assert.fail("framework @DOC text names a closed ß.<kind>.<name>: " + line);
        applicationClosed++;
    }
    assert.ok(checked > 0, "the map holds no fun/run/store/commands/rpc entry at all");

    const find = (needle) => lines.find((l) => l.startsWith("- " + needle));
    assert.ok(find("`this.run.generateNamespaceMap` · `this.ingress(ß.module.documentation).run.generateNamespaceMap`"), "the module's own entry");
    const store = find('`this.store.SerialCounters` · `this.ingress(ß.module["document-id"]).store.SerialCounters`');
    assert.ok(store && store.includes(" — exports: `get`, `increment`, `set` — "), "store exports: " + store);
    const scoped = find("`this.run.ensureDatabases` · `this.ingress(ß.module.databases).run.ensureDatabases` (worker)");
    assert.ok(scoped && scoped.includes(" — exports: `isBootSyncInProgress` — "), "scope and exports: " + scoped);
    const command = find('`this.commands.probeBatch` · `this.ingress(ß.module["tester@dev"]).commands.probeBatch`');
    assert.ok(command?.includes("/commands/probeBatch.mjs"), "the reference command's entry: " + command);
    assert.equal(command.includes("exports:"), false, "a command's exports are not shown as callable: " + command);
    assert.match(md, DEVLOG_LINE, "the ß.devlog global line no-shipped-devlog resolves");

    this.log("namespace-map: " + checked + " fun/run/store/commands/rpc lines in callable form, e.g.\n" + store + "\n" + scoped);
    if (applicationClosed) this.ntc("namespace-map: " + applicationClosed + " application @DOC description(s) still name a closed ß.<kind>.<name>");
}
