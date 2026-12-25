// @DOC Pins who may use each framework aid over MCP (the `permission` declarations) and the one decision `runner.permits(store)` that tools/list and tools/call share
//
// The table below is restated on purpose: reading the declarations and comparing them with themselves would
// pin nothing. Changing a line here is the review event for widening or narrowing an aid. The route-level
// proof with real accounts is @system-modules/mcp-principal/selftest@mcp/aid-authorization-oauth@dev.mjs.
import assert from "node:assert/strict";

export const serial = "Checks every live aid registration and must not see temporary probes installed by concurrent selftests.";

const DEV_ADMIN = ["developer", "database-administration"];
const EXPECTED = {
    "system-aid.date-and-time": "authenticated",
    "user-aid.user-account": "authenticated",
    "interaction-aid.read-screen": "authenticated",
    "database.database-read": "authenticated",
    "database.database-write": "authenticated",
    "document-drafts.document-draft": "authenticated",
    "fox-actions.fox-action": "authenticated",
    "mcp-server.ping": "authenticated",
    "tester@dev.command-probe": "authenticated",
    "system-aid.system-log": DEV_ADMIN,
    "document-seeder.database-seed-read": DEV_ADMIN,
    "datamemory.sensor-data": DEV_ADMIN,
    "documentation.documentation": DEV_ADMIN,
    "usage.system-metrics": DEV_ADMIN,
    "zerotier.zerotier": DEV_ADMIN,
    "mcp-server.listTools": DEV_ADMIN,
    "mcp-server.serverInfo": DEV_ADMIN,
    "database.collection-definition": ["developer"],
    // No declaration: administrators only (in-app aids, outside every MCP category ceiling, and fixtures).
    "interaction-aid.ui-interaction": null,
    "devpanel-reporter.report-issue": null,
    "conversation-blocks.show-blocks": null,
    "conversation-blocks.ask": null,
    "fox-conversation.fox-session": null,
    "tester@dev.actor-probe": null,
    "tester@dev.risk-probe": null,
};

// Who is admitted, per declaration kind: [colleague, administrator, developer].
const MATRIX = [
    ["mcp-server.ping", [true, true, true]],
    ["mcp-server.listTools", [false, true, true]],
    ["database.collection-definition", [false, false, true]],
    ["interaction-aid.ui-interaction", [false, true, false]],
    ["tester@dev.actor-probe", [false, true, false]],
];
const ACTORS = [
    { user_id: "permission-matrix", permissions: {} },
    { user_id: "permission-matrix", permissions: { "database-administration": true } },
    { user_id: "permission-matrix", permissions: { developer: true } },
];
const EVERYTHING = { "database-administration": true, developer: true };

function runner(id) {
    const dot = id.indexOf(".");
    return ß.ModuleManager.getModuleExports(id.substring(0, dot), "aid")?.[id.substring(dot + 1)] || null;
}

export default async function aidPermissionDeclarations() {
    const surface = ß.ModuleManager.listSurface("aid");
    assert.ok(surface.length > 0, "no aid is registered on this thread");
    for (const { module, name, value } of surface) {
        assert.equal(typeof value.permits, "function", module + "." + name + " has no permits() decision, so MCP refuses it everywhere");
        const p = value.permission;
        assert.ok(
            p === null || p === "authenticated" || (Array.isArray(p) && Object.isFrozen(p) && p.length > 0),
            module + "." + name + " has a malformed normalized permission: " + JSON.stringify(p),
        );
        // Never admitted without an identity, and never under SYSTEM, whatever the store holds.
        assert.equal(value.permits({ user_id: null, permissions: EVERYTHING }), false, module + "." + name + " admits a store without user_id");
        assert.equal(
            await ß.context.runAsSystem(async () => value.permits({ user_id: "system-probe", permissions: EVERYTHING })),
            false,
            module + "." + name + " admits under SYSTEM context",
        );
    }

    let checked = 0;
    for (const [id, expected] of Object.entries(EXPECTED)) {
        const tool = runner(id);
        if (!tool) continue; // not loaded in this composition (a module, or a @dev fixture in production)
        assert.deepEqual(tool.permission, expected, id + " declares " + JSON.stringify(tool.permission) + ", expected " + JSON.stringify(expected));
        checked++;
    }
    assert.ok(runner("mcp-server.ping") && runner("mcp-server.listTools"), "mcp-server's own aids are missing, the table check would be vacuous");

    for (const [id, admitted] of MATRIX) {
        const tool = runner(id);
        if (!tool) continue;
        ACTORS.forEach((store, i) => assert.equal(tool.permits(store), admitted[i], id + " for " + ["colleague", "administrator", "developer"][i] + " should be " + admitted[i]));
    }
    assert.ok(checked >= 2);
}
