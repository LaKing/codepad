// @DOC Socket handler for workspaces store - provides init, add, select, remove, open, toggle operations
// Syncs workspace state (file tree, open pad, expanded folders) between server and all connected clients

// Module scope, NOT per-socket: a handler instance exists per connection, so a per-instance guard
// would let N clients each start their own full rescan of every root.
let reloadAllInFlight = null;

// Single-flight coalesces OVERLAPPING calls; it does not stop a client issuing them back to back.
// reloadAll recursively rescans every root, refreshes every log and broadcasts every workspace, so
// sequential spamming is a CPU and broadcast amplifier. Enforce a floor between completed runs.
const RELOAD_COOLDOWN_MS = Number.isFinite(Number(ß.RELOAD_COOLDOWN_MS)) ? Number(ß.RELOAD_COOLDOWN_MS) : 5000;
let reloadAllLastFinished = 0;

// Only a *-project directory name can be adopted by discovery (and becomes its default workspace's
// name), so only such a name is worth a discovery pass when it is not a known workspace.
function isDiscoverableName(name) {
    return typeof name === "string" && name.length <= 128 && name.endsWith("-project") && name !== "-project" && !/[\0/\\]/.test(name);
}

export default async function ({ _id, sid, lang }) {
    const Projects = this.Projects;
    // Roots the scanner is allowed to descend into via a symlink — read fresh on every rescan so
    // a project registered since this socket connected is included. (audit #007)
    const projectRoots = () => Projects.list().map((p) => Projects.getRoot(p)).filter(Boolean);
    const socket = ß.io.sockets.sockets.get(sid);
    const Workspaces = this.store.Workspaces;

    // What the project picker is told: the offered projects, plus everything on disk that is NOT
    // offered and why (refused, failed, still activating), so a missing folder is explained in the UI.
    const projectsView = () => ({ projects: Projects.active(), problems: Projects.problems(), autoDiscovery: !ß.PROJECTS });

    const session = await socket.data?.getSession?.();
    const username = session?.username || "Codepad-user";

    return {
        on: () => ({
            init: async () => {
                return { username, workspaces: Workspaces.read(), defaultLayout: Workspaces.defaultLayout(), ...projectsView() };
            },
            // Returns an explicit {ok, err}: the dialog used to close on every call because the
            // client assumed success, so a refusal (capacity, unknown project, name collision)
            // looked identical to a created workspace.
            add: async ({ form }) => {
                const workspace = form?.name;
                if (!workspace || typeof workspace !== "string" || workspace.length > 128 || workspace.includes("\0")) {
                    this.error("Invalid workspace name", form?.name);
                    return { ok: false, err: "Invalid workspace name" };
                }
                // Validate the project server-side. An unknown/omitted project resolves to an
                // undefined root that poisons the shared workspaceMap and crashes read()
                // (path.relative(undefined, …) → thread crash for every user). (audit #009/#010)
                if (!Projects.active().includes(form.project)) {
                    this.error("Unknown project", form?.project);
                    return { ok: false, err: "That project is not available" };
                }
                // Refuse a name collision outright. An existing workspace is shared collaborative
                // state — someone may be sitting in it with an open pad and expanded folders — so
                // "create" must never silently reset it.
                if (Workspaces.list().includes(workspace)) {
                    this.error("Workspace already exists", workspace);
                    return { ok: false, err: "A workspace with that name already exists" };
                }
                // Bound the shared map so a client cannot loop `add` to exhaust memory. (audit #016)
                if (Workspaces.list().length >= 1000) {
                    this.error("Workspace limit reached");
                    return { ok: false, err: "Workspace limit reached" };
                }
                // overwrite:false as defence in depth — the store is the last line before shared state.
                if (!Workspaces.add(workspace, { ...form, overwrite: false })) {
                    this.error("Could not create workspace", workspace);
                    return { ok: false, err: "Could not create workspace" };
                }
                socket.data.workspace = workspace;
                socket.data.project = form.project;
                ß.io.emit("workspaces:store:update", { workspaces: Workspaces.read() });
                return { ok: true };
            },
            select: async ({ workspace }) => {
                // A deep link (/workspace/<name>-project) can name a project whose directory was
                // created after boot. Its default workspace is named after the project, so run
                // discovery once before refusing; the projectLoaded hook then registers the
                // workspace. Gated on the *-project shape, the only names discovery can adopt, so an
                // arbitrary name does not trigger a PROJECTSDIR rescan. Projects.refresh() is
                // single-flight and its activation wait is bounded.
                if (!Workspaces.list().includes(workspace) && isDiscoverableName(workspace)) {
                    const added = await Projects.refresh();
                    if (added.length) {
                        this.msg("Discovered new projects: " + added.join(", "));
                        // Every client needs the new workspace (and the selecting client needs it in
                        // its map before the ack lands), exactly as scanProjects broadcasts it.
                        ß.io.emit("workspaces:store:update", { workspaces: Workspaces.read() });
                    }
                }
                if (!Workspaces.list().includes(workspace)) {
                    ß.io.emit("workspaces:store:update", { workspaces: Workspaces.read() });
                    this.error("No such workspace", workspace);
                    return {};
                }
                socket.data.workspace = workspace;
                socket.data.project = Workspaces.at(workspace).project();
                return { workspace };
            },
            remove: async ({ workspace }) => {
                Workspaces.remove(workspace);
                ß.io.emit("workspaces:store:update", { workspaces: Workspaces.read() });
                return {};
            },
            // `file`/`folder` are raw client input that lands in shared state read by every
            // collaborator, so they are validated here AND in the store. Reject rather than
            // broadcast: a rejected op must not emit an update at all.
            open: async ({ workspace, file }) => {
                const Workspace = Workspaces.at(workspace);
                if (!Workspace.root()) return {};
                if (!Workspace.open(file)) {
                    this.error("Invalid file path for open", file);
                    return {};
                }
                ß.io.emit("workspaces:store:update", { workspace: { [workspace]: Workspace.read() } });
                return {};
            },
            toggle: async ({ workspace, folder }) => {
                const Workspace = Workspaces.at(workspace);
                if (!Workspace.root()) return {};
                if (!Workspace.toggle(folder)) {
                    this.error("Invalid folder for toggle", folder);
                    return {};
                }
                ß.io.emit("workspaces:store:update", { workspace: { [workspace]: Workspace.read() } });
                return {};
            },
            setActiveTab: async ({ workspace, tab }) => {
                // The bottom-panel selection is shared session state, so validate against what the
                // SOCKET is bound to, not against the client's own claim: `workspace` and `tab` both
                // come from the client, so a prefix check of one against the other proves nothing.
                // Mirrors how terminal/socket/Terminal.mjs authorizes every session op.
                if (!socket.data?.workspace || workspace !== socket.data.workspace) {
                    this.error("Active tab for a workspace this socket is not bound to", workspace);
                    return {};
                }
                // Check the id SHAPE exactly. "<workspace>:term:not-real" passes a prefix test and
                // names a session that can never exist — blanking the panel for every collaborator.
                const termPrefix = `${workspace}:term:`;
                const isTerminalTab = typeof tab === "string" && tab.startsWith(termPrefix) && /^\d+$/.test(tab.slice(termPrefix.length));
                if (tab !== "logs" && !isTerminalTab) {
                    this.error("Invalid active tab", tab);
                    return {};
                }
                const Workspace = Workspaces.at(workspace);
                Workspace.setActiveTab(tab);
                ß.io.emit("workspaces:store:update", { workspace: { [workspace]: Workspace.read() } });
                return {};
            },
            setLayout: async ({ workspace, layout }) => {
                // Shared view state, authorized exactly like setActiveTab: only the workspace this
                // socket is bound to, and the store rejects anything but two finite percentages.
                if (!socket.data?.workspace || workspace !== socket.data.workspace) {
                    this.error("Layout for a workspace this socket is not bound to", workspace);
                    return {};
                }
                const Workspace = Workspaces.at(workspace);
                if (!Workspace.setLayout(layout)) {
                    this.error("Invalid layout", layout);
                    return {};
                }
                ß.io.emit("workspaces:store:update", { workspace: { [workspace]: Workspace.read() } });
                return {};
            },
            update: async ({ workspace }) => {
                const Workspace = Workspaces.at(workspace);
                ß.io.emit("workspaces:store:update", { workspace: { [workspace]: Workspace.read() } });
                return {};
            },
            // The filetree refresh button. A true full rebuild, in this order: re-read the entire
            // directory structure from disk (which also drops entries whose files are gone), then
            // discard expanded paths that no longer resolve, then broadcast the COMPLETE workspace
            // set rather than this one workspace. Emitting only the caller's workspace left every
            // other workspace on the same root showing the pre-refresh tree.
            reload: async ({ workspace }) => {
                const Workspace = Workspaces.at(workspace);
                const root = Workspace.root();
                const project = Workspace.project();
                if (root) {
                    // Prune ONLY after a complete scan: an incomplete walk cannot distinguish
                    // "deleted" from "unreadable", and pruning on it would close pads and collapse
                    // folders over a transient I/O or permission error — then broadcast that loss.
                    const { complete } = (await this.Files.rescan(root, projectRoots(), project)) || {};
                    if (complete) Workspaces.pruneSubdirs(root);
                    else this.error("Filetree reload was incomplete for", root);
                }
                // Refresh logs for this workspace's project
                if (project) await this.Logs.refresh({ project });
                ß.io.emit("workspaces:store:update", { workspaces: Workspaces.read() });
                return {};
            },
            reloadAll: async () => {
                // Single-flight: this recursively rescans every root and rebuilds every workspace
                // tree, and any authenticated socket can spam the button. Concurrent callers share
                // one run rather than queueing a backlog of full scans behind the per-root locks.
                if (reloadAllInFlight) return await reloadAllInFlight;
                const since = Date.now() - reloadAllLastFinished;
                if (since < RELOAD_COOLDOWN_MS) {
                    this.ntc(`reloadAll refused: ${RELOAD_COOLDOWN_MS - since}ms of cooldown remaining`);
                    return { ...projectsView(), throttled: true };
                }

                reloadAllInFlight = (async () => {
                    // Pick up *-project directories created since boot, so a brand-new project is
                    // watched and offered in the Add Workspace list without restarting codepad.
                    const added = await Projects.refresh();
                    if (added.length) this.msg("Discovered new projects: " + added.join(", "));
                    // Discovery already ran a full recursive scan for each new project via its
                    // loader; rescanning those roots immediately would just repeat the work.
                    const freshlyScanned = new Set(added.map((p) => Projects.getRoot(p)).filter(Boolean));

                    // Rescan each unique workspace root ONCE, carrying its owning project so the
                    // aliases it registers are attributed correctly — an alias stored with a null
                    // project makes later mirrored events fall back to the emitting project and
                    // address the wrong project's consumers.
                    const rootOwners = new Map();
                    for (const workspace of Workspaces.list()) {
                        const Workspace = Workspaces.at(workspace);
                        const root = Workspace.root();
                        if (root && !rootOwners.has(root)) rootOwners.set(root, Workspace.project());
                    }

                    const allRoots = projectRoots();
                    for (const [root, project] of rootOwners) {
                        if (freshlyScanned.has(root)) continue;
                        const { complete } = (await this.Files.rescan(root, allRoots, project)) || {};
                        if (complete) Workspaces.pruneSubdirs(root);
                        else this.error("Rescan was incomplete for", root);
                    }
                    // Refresh all project logs
                    await this.Logs.refreshAll();
                    ß.io.emit("workspaces:store:update", { workspaces: Workspaces.read() });
                    return projectsView();
                })();

                try {
                    return await reloadAllInFlight;
                } finally {
                    reloadAllInFlight = null;
                    reloadAllLastFinished = Date.now();
                }
            },
            // Cheap project-only rescan, for the Add Workspace dialog: no file rescan, just pick
            // up newly created *-project directories and start watching them.
            scanProjects: async () => {
                const added = await Projects.refresh();
                if (added.length) {
                    this.msg("Discovered new projects: " + added.join(", "));
                    // Each discovery created a default workspace via the projectLoaded hook. Return
                    // the project list AND broadcast the workspace set, or already-connected clients
                    // would not see the new workspace until a reconnect or an unrelated full update.
                    ß.io.emit("workspaces:store:update", { workspaces: Workspaces.read() });
                }
                return projectsView();
            },
        }),
    };
}
