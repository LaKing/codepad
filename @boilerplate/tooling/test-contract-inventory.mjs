// @DOC Offline check of the contract inventory on the real framework tree: known RPC, IPC and channel contracts, their closures, and zero unannotated unresolved sites.
//
// Reads the tree it runs in (the framework checkout or a release image) and writes nothing. A failure names the
// contract or the site; fix the discovery (contract-sites.mjs) or annotate the site (rollout-contracts.md, "Tags").
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { loadParser } from "./import-specifiers.mjs";
import { buildInventory, SIDES } from "./contract-inventory.mjs";
import { gate, rollout } from "./contract-plan.mjs";
import { formatInventory } from "./contract-format.mjs";

if (loadParser() === null && !process.execArgv.includes("--expose-internals")) {
    const child = spawnSync(process.execPath, ["--expose-internals", ...process.argv.slice(1)], { stdio: "inherit" });
    process.exit(child.status ?? 1);
}
const parser = loadParser();
const root = process.cwd();
const service = (roles = {}) => ({ lifecycle: "service", roles });
const registry = {
    dev: false,
    threads: {
        proxy: { lifecycle: "essential", roles: {} },
        admin: service({ servers: { port: 8001, build: "admin" } }),
        login: service({ servers: { port: 8002, build: "login" } }),
        fox: service({ servers: { port: 8003, build: "fox" } }),
        share: service({ servers: { port: 8004 } }),
        sensor: service(),
        worker: service(),
        mcp: service({ servers: { port: 8005 } }),
        builder: { lifecycle: "task", roles: { builder: {} } },
    },
};
const inv = buildInventory({ root, parser, registry });
const sites = (id, side) => (inv.contracts.get(id)?.sites ?? []).filter((s) => s.side === side);
let ran = 0;
const check = (fn) => (fn(), ran++);

// An application deployment runs this too: the strict checks cover the framework (@) collections, which this repository owns.
const framework = (file) => file.startsWith("@");
check(() => assert.deepEqual(inv.failures, [], "the inventory reads every file"));
check(() => {
    const open = inv.unresolved.filter((u) => framework(u.file));
    assert.deepEqual(open, [], "every unresolved site is declared with @contract or @contract-none:\n" + JSON.stringify(open, null, 1));
});
// AC1: every handler file is a handler site, every non-optional caller has a handler, every IPC listener an emitter.
check(() => {
    const handlers = [...inv.files].filter((f) => /^@[^/]+-modules\/[^/]+\/rpc(@[^/]+)?\/[^/]+\.mjs$/.test(f));
    const listed = new Set([...inv.contracts.values()].flatMap((c) => c.sites.filter((s) => s.side === "handler").map((s) => s.file)));
    assert.deepEqual(
        handlers.filter((f) => !listed.has(f)),
        [],
        "handler files without a handler site",
    );
});
check(() => {
    const dangling = [...inv.contracts.values()].filter(
        (c) => c.kind === "rpc" && !c.sites.some((s) => s.side === "handler") && c.sites.some((s) => !s.optional && framework(s.file)),
    );
    assert.deepEqual(
        dangling.map((c) => c.id),
        [],
        "callers without a handler",
    );
});
check(() => {
    const silent = [...inv.contracts.values()].filter(
        (c) => c.kind === "ipc" && c.sites.some((s) => s.side === "listener" && framework(s.file)) && !c.sites.some((s) => s.side === "emitter"),
    );
    assert.deepEqual(
        silent.map((c) => c.id),
        [],
        "IPC listeners without an emitter",
    );
});
// The known contracts below are in modules that every deployment composes: an application without @fox-modules runs this check too.
check(() =>
    assert.deepEqual(
        sites("rpc:socketio/listSockets", "caller")
            .map((s) => s.file)
            .sort(),
        ["@fastify-modules/socketio/run@servers/resolveTargetClient.mjs", "@login-modules/userlist/run@servers/roster.mjs"],
    ),
);
check(() => assert.ok(sites("ipc:permissions:changed", "emitter").length > 0 && sites("ipc:permissions:changed", "listener").length > 0, "permissions:changed has both sides"));
// AC2: a channel pairs its admin.vue client with its admin.channel server; the client runs on the builder and the serving thread.
check(() => {
    const [client] = sites("channel:userlist/Userlist", "client");
    assert.equal(sites("channel:userlist/Userlist", "server")[0]?.file, "@login-modules/userlist/admin.channel/Userlist.mjs");
    assert.deepEqual(inv.siteThreads(client), ["admin", "builder"]);
});
// AC1 closures: the module entry that supplies this.<member>, and the ß.<name> publisher.
check(() => {
    const handler = sites("rpc:database/operation", "handler").find((s) => s.file.endsWith("@worker.mjs"));
    assert.ok(inv.closure(handler.file).has("@database-modules/database/module@worker.mjs"), "operation@worker.mjs closure holds module@worker.mjs");
    assert.deepEqual(inv.siteThreads(handler), ["worker"]);
});
check(() =>
    assert.ok(
        inv.closure("@database-modules/collections/rpc/onCollectionsDocumentSave.mjs").has("@database-modules/database/ß.database.mjs"),
        "the ß.database publisher is in the closure",
    ),
);
// AC1 dependency set: each entry names its closure files (request, reply, payload) and its transport files, in --json and in text.
check(() => {
    const json = new Map(JSON.parse(formatInventory(inv, true)).contracts.map((c) => [c.id, c]));
    const text = formatInventory(inv).split("\n");
    const block = (id) =>
        text.slice(
            text.indexOf(id) + 1,
            text.findIndex((line, i) => i > text.indexOf(id) && !line.startsWith("  ")),
        );
    const expected = {
        "rpc:socketio/listSockets": ["@fastify-modules/socketio/run@servers/resolveTargetClient.mjs", "@login-modules/userlist/run@servers/roster.mjs"],
        "rpc:database/operation": ["@database-modules/database/module@worker.mjs", "@database-modules/database/rpc/operation@worker.mjs"],
    };
    for (const [id, files] of Object.entries(expected)) {
        const { closure, transport } = json.get(id).dependsOn;
        for (const site of json.get(id).sites) assert.ok(closure.includes(site.file), id + " closure holds its site " + site.file);
        for (const file of files) assert.ok(closure.includes(file), id + " closure holds " + file);
        assert.ok(transport.length > 0 && transport.every((p) => p.startsWith("@boilerplate-loaders/rpc/")), id + " transport: " + transport.join(" "));
        const lines = block(id);
        assert.ok(lines.includes("  depends closure (" + closure.length + "): " + closure.join(" ")), id + " text closure line");
        assert.ok(lines.includes("  depends transport (" + transport.length + "): " + transport.join(" ")), id + " text transport line");
    }
});
// AC3: the code-owned declarations resolve.
check(() => {
    for (const name of ["replicaSubscribe", "replicaResync", "replicaUnsubscribe"])
        assert.ok(
            sites("rpc:database-replica/" + name, "caller").some((s) => s.declared && s.file.endsWith("admin.channel/ReplicaSubscriptions.mjs")),
            name + " declared caller",
        );
    assert.ok(
        sites("rpc:tester/runSelftests", "caller").some((s) => s.declared),
        "runSelftests declared caller",
    );
});
// AC3: a change outside every closure (hooks are not followed) marks the sites on its threads as possibly changed.
check(() => {
    const changed = "@database-modules/database/hooks@worker/clicmd.orphan-files.mjs";
    const candidateFiles = Object.fromEntries([...inv.files].map((f) => [f, { sha256: "c" }]));
    const deployedFiles = { ...candidateFiles, [changed]: { sha256: "d" } };
    const r = rollout({ root, parser, changes: [{ name: changed, kind: "M" }], deployedFiles, candidateFiles, registry });
    assert.deepEqual(r.unattributed, [{ path: changed, threads: ["worker"] }]);
    const handler = r.contracts.find((c) => c.id === "rpc:database/operation").sites.find((s) => s.file.endsWith("operation@worker.mjs"));
    assert.equal(handler.changed, "possibly changed via unattributed " + changed);
    // The gate on the same tree with no deployed receipt refuses nothing.
    const refusals = gate({ image: root, candidateFiles, deployedFiles: null, parser });
    assert.deepEqual(
        refusals.filter((x) => /[ (]@[\w-]+-(general|loaders|modules)\//.test(x)),
        [],
    );
});
assert.equal(ran, 13, "every check ran");
const count = (kind) => [...inv.contracts.values()].filter((c) => c.kind === kind).length;
process.stdout.write(
    "contract inventory: " +
        ran +
        " checks passed (" +
        Object.keys(SIDES)
            .map((k) => count(k) + " " + k)
            .join(", ") +
        ", 0 unresolved in @ collections)\n",
);
