// @DOC Regression: default workspace tile layout config (config/workspace-layout.json), validator, store initialization, and open() reveal behavior.
// Safe on a live thread: uses unique scratch names with overwrite:false and removes only entries it actually created.
import { randomUUID } from "node:crypto";
import layoutDefinition, { validate } from "../config/layout.mjs";
import { add, at, defaultLayout, normalizeLayout, remove } from "../store@servers/Workspaces.mjs";

function assert(condition, message) {
    if (!condition) throw new Error("default-layout: " + message);
}

function makeContext(layoutConfig) {
    return {
        config: layoutConfig === undefined ? {} : { layout: layoutConfig },
        Projects: { getRoot: (project) => (project === "selftest-project" ? "/srv/selftest-project" : undefined) },
        Files: { getTree: () => ({ tree: {} }) },
    };
}

export default async function () {
    // --- config definition and validator ---------------------------------------------------------
    const def = layoutDefinition();
    assert(def.file === "workspace-layout.json", "configFile");
    assert(def.defaults.main === 80 && def.defaults.side === 20, "configDefaults " + JSON.stringify(def.defaults));
    assert(def.validate === validate, "configExportsValidator");

    assert(validate({ main: 0, side: 20 }) === true, "validatesTerminalFullscreen");
    assert(validate({ main: 80, side: 20 }) === true, "validatesClassicSplit");
    assert(validate({ main: 100, side: 0 }) === true, "validatesBounds");
    assert(validate({ main: 33.33, side: 25.5 }) === true, "validatesDecimals");
    assert(validate({ main: -1, side: 20 }) === false, "rejectsNegativeMain");
    assert(validate({ main: 101, side: 20 }) === false, "rejectsOverflowMain");
    assert(validate({ main: 0, side: -0.1 }) === false, "rejectsNegativeSide");
    assert(validate({ main: 0, side: 100.1 }) === false, "rejectsOverflowSide");
    assert(validate({ main: Number.NaN, side: 20 }) === false, "rejectsNaN");
    assert(validate({ main: Number.POSITIVE_INFINITY, side: 20 }) === false, "rejectsInfinity");
    assert(validate({ main: "0", side: 20 }) === false, "rejectsStringValue");
    assert(validate({ main: 0 }) === false, "rejectsMissingSide");
    assert(validate({}) === false, "rejectsEmptyObject");
    assert(validate(null) === false && validate([]) === false && validate("x") === false, "rejectsNonObject");

    // --- live loader wiring (when running inside a booted thread) --------------------------------
    if (this?.config && Object.prototype.hasOwnProperty.call(this.config, "layout")) {
        assert(validate(this.config.layout) === true, "liveConfigValidates");
    }
    if (this?.store?.Workspaces?.defaultLayout) {
        const liveDefault = this.store.Workspaces.defaultLayout();
        assert(validate(liveDefault) === true, "liveStoreDefaultLayoutValidates");
    }

    // --- normalizeLayout & defaultLayout ---------------------------------------------------------
    assert(normalizeLayout([]) === null, "normalizeRejectsArray");
    const fallback = defaultLayout.call(makeContext(undefined));
    assert(fallback.main === 80 && fallback.side === 20, "fallbackIsClassicSplit");

    const invalidFallback = defaultLayout.call(makeContext({ main: -5, side: 20 }));
    assert(invalidFallback.main === 80 && invalidFallback.side === 20, "invalidConfigFallsBack");

    const configured = defaultLayout.call(makeContext({ main: 0, side: 25 }));
    assert(configured.main === 0 && configured.side === 25, "readsConfiguredLayout");

    // --- store add() & open() reveal behavior ----------------------------------------------------
    const wsDefault = "selftest-layout-default-" + randomUUID().slice(0, 8);
    const wsCollapsed = "selftest-layout-collapsed-" + randomUUID().slice(0, 8);
    const wsConfigured = "selftest-layout-config-" + randomUUID().slice(0, 8);
    const created = [];
    try {
        const ctxDefault = makeContext(undefined);
        const addedDefault = add.call(ctxDefault, wsDefault, { project: "selftest-project", overwrite: false });
        assert(addedDefault === true, "addsDefaultWorkspace");
        created.push(wsDefault);
        const accessorDefault = at.call(ctxDefault, wsDefault);
        const recDefault = accessorDefault.read();
        assert(recDefault.layout.main === 80 && recDefault.layout.side === 20, "newWorkspaceUsesFallbackLayout");

        const ctxCollapsed = makeContext({ main: 0, side: 25 });
        const addedCollapsed = add.call(ctxCollapsed, wsCollapsed, { project: "selftest-project", overwrite: false });
        assert(addedCollapsed === true, "addsCollapsedWorkspace");
        created.push(wsCollapsed);
        const accessorCollapsed = at.call(ctxCollapsed, wsCollapsed);
        const recCollapsed = accessorCollapsed.read();
        assert(recCollapsed.layout.main === 0 && recCollapsed.layout.side === 25, "newWorkspaceUsesCollapsedConfig");

        // Opening a file while the editor pane is collapsed (main === 0) reveals it and preserves side.
        assert(accessorCollapsed.open("README.md", 1) === true, "opensFileInCollapsedWorkspace");
        const recRevealed = accessorCollapsed.read();
        assert(recRevealed.layout.main === 80 && recRevealed.layout.side === 25, "openRevealsCollapsedEditor");

        const ctxConfigured = makeContext({ main: 65, side: 30 });
        const addedConfigured = add.call(ctxConfigured, wsConfigured, { project: "selftest-project", overwrite: false });
        assert(addedConfigured === true, "addsConfiguredWorkspace");
        created.push(wsConfigured);
        const accessorConfigured = at.call(ctxConfigured, wsConfigured);
        const recConfigured = accessorConfigured.read();
        assert(recConfigured.layout.main === 65 && recConfigured.layout.side === 30, "newWorkspaceUsesConfiguredLayout");

        // Opening a file when the editor pane is already visible leaves the user's layout untouched.
        assert(accessorConfigured.open("README.md", 1) === true, "opensFileInVisibleWorkspace");
        const recStillVisible = accessorConfigured.read();
        assert(recStillVisible.layout.main === 65 && recStillVisible.layout.side === 30, "openPreservesVisibleLayout");
    } finally {
        for (const name of created) remove(name);
    }
}
