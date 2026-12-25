// @DOC Exercise check-aid-parity.mjs on fixture trees: every site form it must see, every coverage form, the ratchet and the inventory, with an empty scratch directory as argv[2].
//
// The live tree only shows that today's sites are allow-listed; whether the check would SEE a new handler, and
// whether each coverage form passes for the right reason, is pinned here. Three fixture roots under the scratch
// directory: "pass" holds only covered sites (one per form), "fail" one uncovered site per shape the finder must
// read (wrapped, renamed, computed, escaped, unresolved Fox, a name match without a relation), "ratchet" two
// uncovered keys for the allow-list arithmetic. Compared as exact multisets: a missing key is a blind spot.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadParser } from "./import-specifiers.mjs";
import { censusDigest } from "./allow-list-ratchet.mjs";
import { findSites } from "./aid-parity-sites.mjs";
import { inventory, report, uncomposedOf } from "./check-aid-parity.mjs";
import { readApplicationLists } from "./application-allow-lists.mjs";

const parser = loadParser();
if (parser === null) {
    const child = spawnSync(process.execPath, ["--expose-internals", ...process.execArgv, ...process.argv.slice(1)], { stdio: "inherit" });
    process.exit(child.status ?? 2);
}

const CHECKER = path.join(path.dirname(fileURLToPath(import.meta.url)), "check-aid-parity.mjs");
const scratch = path.resolve(process.argv[2]);
assert.deepEqual(readdirSync(scratch), []);

const M = "trial-modules/probe";
const AID = `// @DOC fixture aid\nexport default { parameters: { type: "object", properties: { operation: { type: "string", enum: ["save", "drop"] } } } };\n`;
const COMMAND = "// @DOC fixture command\nexport default () => true;\n";

function plant(root, tree) {
    for (const [file, source] of Object.entries(tree)) {
        const full = path.join(root, file);
        mkdirSync(path.dirname(full), { recursive: true });
        writeFileSync(full, source);
    }
    return root;
}

const keys = (scan) =>
    scan.sites
        .filter((site) => !site.covered)
        .map((site) => site.key)
        .sort();
const cli = (root, flag) => spawnSync(process.execPath, [CHECKER, flag], { cwd: root, encoding: "utf8" });

// pass: one site per coverage form, each covered for its own reason.
const pass = plant(path.join(scratch, "pass"), {
    [M + "/aid/probe-write.mjs"]: AID,
    [M + "/commands/doThing.mjs"]: COMMAND,
    [M + "/hooks/vmNamespace.probe.mjs"]: "// @DOC fixture namespace\nexport default function () {\n    return { CommandProbe: {} };\n}\n",
    [M + "/module.mjs"]: "// @DOC fixture module\nexport default function () {\n    return { doThing: (...args) => this.commands.doThing(...args) };\n}\n",
    [M + "/admin.channel/Covered.mjs"]: [
        "// @DOC fixture channel",
        "export default function ({ Reaction, Receive, Track }) {",
        "    Reaction.viaCommand(async (payload) => this.commands.doThing(payload));",
        "    // Saves the form.",
        "    // @parity aid:probe.probe-write:save",
        "    Reaction.viaAid(async () => {});",
        "    // @parity crud:company.items",
        "    Receive.viaCrud(async () => {});",
        "    // @parity ui-only: opens a local dialog",
        "    Track.viaException(async () => {});",
        "}",
        "",
    ].join("\n"),
    [M + "/documents/actions/probe.mjs"]: '// @DOC fixture seed\nexport default { onAction: read("onAction.mjs") };\n',
    [M + "/documents/actions/probe/onAction.mjs"]: "await CommandProbe.doThing({});\n",
    [M + "/documents/actions/inline.mjs"]: '// @DOC fixture seed\nexport default { onAction: "// @parity fox-only: a local animation\\nplay();" };\n',
    [M + "/documents/actions/annotated.mjs"]: '// @DOC fixture seed\n// @parity aid:probe.probe-write:drop\nexport default { onAction: read("onAction.mjs") };\n',
    [M + "/documents/actions/annotated/onAction.mjs"]: "drop();\n",
});
const passScan = findSites(parser, pass);
assert.deepEqual(passScan.failures, []);
assert.deepEqual(
    passScan.sites.map((site) => site.handler + " " + site.route).sort(),
    [
        "Reaction.viaAid aid:probe.probe-write:save",
        "Reaction.viaCommand command doThing",
        "Receive.viaCrud crud:company.items",
        "Track.viaException ui-only: opens a local dialog",
        "onAction aid:probe.probe-write:drop",
        "onAction command CommandProbe.doThing",
        "onAction fox-only: a local animation",
    ].sort(),
);
let verdict = report(passScan, [], { root: pass, ceiling: 0, census: [] });
assert.equal(verdict.code, 0, verdict.out.join("\n"));
assert.match(verdict.out.at(-1), /^aid-parity OK \(\d+ files, 7 sites, 7 covered, 0 allow-listed of CEILING 0\)$/);

// --list prints nothing for a covered tree; --inventory one row per site and the counts per form.
let run = cli(pass, "--list");
assert.equal(run.status, 0, run.stderr);
assert.equal(run.stdout, "");
run = cli(pass, "--inventory");
assert.equal(run.status, 0, run.stderr);
assert.deepEqual(run.stdout.split("\n").slice(0, 2), ["# Aid parity inventory", ""]);
assert.match(run.stdout, /\| trial-modules\/probe\/admin\.channel\/Covered\.mjs:6 \| Reaction\.viaAid \| Reaction \| aid:probe\.probe-write:save \|/);
assert.match(run.stdout, /\nSites: 7 \(/);
assert.deepEqual(inventory(passScan).slice(0, 3), ["# Aid parity inventory", "", "| Site | Handler | Kind | Coverage |"]);

// fail: every shape is seen as an uncovered site, every bad annotation reported.
const fail = plant(path.join(scratch, "fail"), {
    [M + "/aid/probe-write.mjs"]: AID,
    [M + "/commands/doThing.mjs"]: COMMAND,
    [M + "/commands/photo.mjs"]: COMMAND,
    [M + "/hooks/vmNamespace.camera.mjs"]: "// @DOC fixture namespace\nexport default function () {\n    return { Camera: {} };\n}\n",
    [M + "/admin.channel/Annotations.mjs"]: [
        "// @DOC fixture channel",
        "export default function ({ Reaction }) {",
        "    Reaction.plain(async () => {});",
        "    Reaction.notDeclared(async () => this.commands.undeclared());",
        "    // @parity aid:probe.probe-write:explode",
        "    Reaction.unknownOp(async () => {});",
        "    // @parity aid:probe.nothing:save",
        "    Reaction.unknownAid(async () => {});",
        "    // @parity sometimes",
        "    Reaction.malformed(async () => {});",
        "    // @parity fox-only: wrong kind",
        "    Reaction.wrongKind(async () => {});",
        "    // @parity ui-only: not directly above",
        "",
        "    Reaction.gap(async () => {});",
        "}",
        "",
    ].join("\n"),
    // (a) a wrapper and a Proxy of the registrar: both register, the Proxy target is not handed out.
    [M + "/admin.channel/Wrapped.mjs"]:
        "// @DOC fixture channel\nconst guard = new Proxy(Reaction, { get: (target, name) => target[name] });\nexport default function () {\n    guard.rename(async () => {});\n    GuardedReaction.archive(async () => {});\n}\n",
    // (b) a destructured rename and a plain alias.
    [M + "/admin.channel/Renamed.mjs"]:
        "// @DOC fixture channel\nexport default function ({ Reaction: R, Receive }) {\n    const hear = Receive;\n    R.renamed(async () => {});\n    hear.heard(async () => {});\n}\n",
    // (c) a computed member: the name is not readable, the site still counts.
    [M + "/admin.channel/Computed.mjs"]: "// @DOC fixture channel\nexport default function ({ Reaction }, name) {\n    Reaction[name](async () => {});\n}\n",
    // (d) the registrar handed out; Route.onReceive is no site.
    [M + "/admin.channel/Escaped.mjs"]:
        "// @DOC fixture channel\nexport default function ({ Reaction, Route }) {\n    register(Reaction);\n    Route.onReceive(async () => {});\n}\n",
    // (e) a sidecar that does not exist.
    [M + "/documents/actions/missing.mjs"]: '// @DOC fixture seed\nexport default { onAction: read("gone.mjs") };\n',
    // (f) Camera is a namespace and photo a declared command, but no property maps photo to this.commands.photo.
    [M + "/documents/actions/camera.mjs"]: '// @DOC fixture seed\nexport default { onAction: read("onAction.mjs") };\n',
    [M + "/documents/actions/camera/onAction.mjs"]: "Camera.photo();\n",
    [M + "/documents/actions/wrong.mjs"]: '// @DOC fixture seed\n// @parity ui-only: a local animation\nexport default { onAction: "play();" };\n',
});
const failScan = findSites(parser, fail);
assert.deepEqual(failScan.failures, []);
const at = (file) => M + "/" + file + " ";
const FAIL_KEYS = [
    at("admin.channel/Annotations.mjs") + "Reaction.plain",
    at("admin.channel/Annotations.mjs") + "Reaction.notDeclared",
    at("admin.channel/Annotations.mjs") + "Reaction.unknownOp",
    at("admin.channel/Annotations.mjs") + "Reaction.unknownAid",
    at("admin.channel/Annotations.mjs") + "Reaction.malformed",
    at("admin.channel/Annotations.mjs") + "Reaction.wrongKind",
    at("admin.channel/Annotations.mjs") + "Reaction.gap",
    at("admin.channel/Wrapped.mjs") + "guard.rename",
    at("admin.channel/Wrapped.mjs") + "GuardedReaction.archive",
    at("admin.channel/Renamed.mjs") + "R.renamed",
    at("admin.channel/Renamed.mjs") + "hear.heard",
    at("admin.channel/Computed.mjs") + "Reaction[]",
    at("admin.channel/Escaped.mjs") + "Reaction(escaped)",
    at("documents/actions/missing.mjs") + "onAction(unresolved)",
    at("documents/actions/camera.mjs") + "onAction",
    at("documents/actions/wrong.mjs") + "onAction",
].sort();
assert.deepEqual(keys(failScan), FAIL_KEYS);
assert.equal(failScan.sites.length, FAIL_KEYS.length, "every fail site is uncovered and nothing else is a site");
assert.deepEqual(
    failScan.sites.filter((site) => site.type === "channel").map((site) => site.kind),
    failScan.sites.filter((site) => site.type === "channel").map((site) => (site.handler === "hear.heard" ? "Receive" : "Reaction")),
);
const problems = failScan.sites.flatMap((site) => site.problems);
assert.equal(problems.length, 5, problems.join("\n"));
for (const pattern of [
    /Annotations\.mjs:5 names operation explode, which aid probe\.probe-write does not declare \(save, drop\)/,
    /Annotations\.mjs:7 names no aid probe\.nothing/,
    /Annotations\.mjs:9 malformed @parity annotation 'sometimes'/,
    /Annotations\.mjs:11 @parity fox-only on a channel handler/,
    /wrong\.mjs:2 @parity ui-only on a Fox action/,
])
    assert.ok(
        problems.some((problem) => pattern.test(problem)),
        pattern + " in " + problems.join("\n"),
    );
run = cli(fail, "--list");
assert.equal(run.status, 0, run.stderr);
assert.deepEqual(run.stdout.split("\n").filter(Boolean).sort(), FAIL_KEYS);
verdict = report(failScan, [], { root: fail, ceiling: 0, census: [] });
assert.equal(verdict.code, 1);
assert.ok(verdict.out.some((line) => /Annotations\.mjs:3 Reaction\.plain has no assistant path: .* ui-only: <reason>$/.test(line)));
assert.ok(verdict.out.some((line) => /camera\.mjs:2 onAction has no assistant path: .* fox-only: <reason>$/.test(line)));
assert.equal(verdict.out.at(-2), "aid-parity FAILED (16 uncovered site(s) not allow-listed, 5 bad annotation(s), 0 entr(ies) outside the census, 0 stale)");
// A bad annotation fails even where its site is allow-listed.
verdict = report(failScan, FAIL_KEYS, { root: fail, ceiling: FAIL_KEYS.length, census: FAIL_KEYS.map(censusDigest) });
assert.equal(verdict.code, 1);
assert.match(verdict.out.at(-2), /^aid-parity FAILED \(0 uncovered site\(s\) not allow-listed, 5 bad annotation\(s\)/);

// ratchet: two sites share a key, one entry covers one site.
const ratchet = plant(path.join(scratch, "ratchet"), {
    [M + "/admin.channel/Open.mjs"]:
        "// @DOC fixture channel\nexport default function ({ Reaction }) {\n    Reaction.one(async () => {});\n    Reaction.one(async () => {});\n    Reaction.two(async () => {});\n}\n",
});
const ratchetScan = findSites(parser, ratchet);
const ONE = at("admin.channel/Open.mjs") + "Reaction.one";
const TWO = at("admin.channel/Open.mjs") + "Reaction.two";
const GONE = at("admin.channel/Gone.mjs") + "Reaction.gone";
const ABSENT = "absent-modules/x/admin.channel/B.mjs Reaction.b";
const judge = (entries, ceiling, census = entries, uncomposed = []) => report(ratchetScan, entries, { root: ratchet, ceiling, census: census.map(censusDigest), uncomposed });
const failsWith = (result, pattern) => {
    assert.equal(result.code, 1, result.out.join("\n"));
    assert.ok(
        result.out.some((line) => pattern.test(line)),
        pattern + " in " + result.out.join("\n"),
    );
};
verdict = judge([ONE, ONE, TWO], 3);
assert.equal(verdict.code, 0, verdict.out.join("\n"));
assert.match(verdict.out.at(-1), /3 sites, 0 covered, 3 allow-listed of CEILING 3\)$/);
failsWith(judge([ONE, TWO], 2), /Open\.mjs:4 Reaction\.one has no assistant path/);
failsWith(judge([ONE, ONE, TWO, TWO], 3), /^allow-list grew: 4 entries over CEILING 3/);
failsWith(judge([ONE, ONE, TWO], 3, [ONE, TWO, TWO]), /^allow-list entry outside the frozen census .*Reaction\.one$/);
failsWith(judge([ONE, ONE, TWO, GONE], 4), /^stale allow-list entry .*Gone\.mjs Reaction\.gone$/);
failsWith(judge([ONE, ONE, TWO], 4), /^allow-list shrank to 3: lower CEILING in check-aid-parity\.mjs to match$/);
failsWith(judge([ONE, ONE, TWO, ABSENT], 4), /^stale allow-list entry .*absent-modules/);
verdict = judge([ONE, ONE, TWO, ABSENT], 4, [ONE, ONE, TWO, ABSENT], ["absent-modules"]);
assert.equal(verdict.code, 0, verdict.out.join("\n"));
assert.ok(verdict.out.some((line) => line.startsWith("not judged for staleness, their collection is outside this composition (uncomposed: absent-modules): " + ABSENT)));

// The composition: a fixture holding no framework collection judges everything; one holding some leaves the rest out.
assert.deepEqual(uncomposedOf(ratchet), []);
mkdirSync(path.join(scratch, "composed", "@system-modules"), { recursive: true });
const absent = uncomposedOf(path.join(scratch, "composed"));
assert.ok(absent.length > 0 && !absent.includes("@system-modules"), absent.join(", "));

// The application list at the root covers that root's own sites, with its own ratchet.
const applicationList = (entries, ceiling, census = entries) => {
    writeFileSync(
        path.join(ratchet, "aid-parity.allow.txt"),
        ["# fixture", "CEILING " + ceiling, ...census.map((entry) => "CENSUS " + censusDigest(entry)), ...entries, ""].join("\n"),
    );
    const read = readApplicationLists("aid-parity", [ratchet]);
    assert.deepEqual(read.failures, []);
    return report(ratchetScan, [], { applications: read.lists, root: ratchet, ceiling: 0, census: [] });
};
verdict = applicationList([ONE, ONE, TWO], 3);
assert.equal(verdict.code, 0, verdict.out.join("\n"));
assert.ok(verdict.out.some((line) => /^aid-parity application list .*aid-parity\.allow\.txt: 3 entries of CEILING 3$/.test(line)));
failsWith(applicationList([ONE, ONE, TWO], 3, [ONE, TWO, TWO]), /application allow-list entry outside its CENSUS .*Reaction\.one$/);
failsWith(applicationList([ONE, TWO], 2), /Open\.mjs:4 Reaction\.one has no assistant path/);

process.stdout.write("aid-parity checks passed\n");
