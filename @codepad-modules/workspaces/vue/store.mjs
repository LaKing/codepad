// @DOC Pinia store for workspaces - syncs with server via socket, provides workspace CRUD and file/folder operations
// Exports: select, add, remove, read, projects, problems, autoDiscovery, at (accessor for pad, tree, open, toggle), loading state
import { defineStore } from "pinia";
import { reactive } from "vue";

import { Socket } from "@/socketio-client/Client.mjs";
const { $socket } = Socket({ module: "#!ß module #!", source: "#!ß source #!" });

import { useRouter } from "vue-router";
export const useWorkspaceStore = defineStore("workspace-store", () => {
    const router = useRouter();

    const WorkspacesMap = reactive(new Map());

    const data = reactive({
        projects: {},
        // *-project folders on disk that are not offered, with the server's reason (refused, failed,
        // still activating), and whether auto-discovery is on at all (off when ß.PROJECTS is set).
        problems: [],
        autoDiscovery: true,
        defaultLayout: { main: 80, side: 20 },
        loading: true,
    });

    // Every acknowledgement that carries the project list also carries why folders are missing.
    function applyProjects({ projects, problems, autoDiscovery } = {}) {
        if (projects) data.projects = projects;
        if (Array.isArray(problems)) data.problems = problems;
        if (typeof autoDiscovery === "boolean") data.autoDiscovery = autoDiscovery;
    }

    function apply({ workspaces, workspace } = {}) {
        if (workspaces) {
            WorkspacesMap.clear();
            for (const i in workspaces) {
                WorkspacesMap.set(i, workspaces[i]);
            }
        }
        if (workspace) {
            for (const i in workspace) {
                WorkspacesMap.set(i, workspace[i]);
            }
        }
    }

    $socket.on("update", apply);

    async function initWorkspace() {
        $socket.emit("init",  (o) => {
            data.workspace = o.workspace;
            if (o.defaultLayout) data.defaultLayout = o.defaultLayout;
            applyProjects(o);
            apply(o);
            data.loading = false;
        });
    }

    const loading = () => data.loading;

    function select(workspace) {
        $socket.emit("select", { workspace }, ({ workspace }) => {
            data.workspace = workspace;

            if (!workspace) return router.push("/");
            if (router.currentRoute.path !== "/workspace/" + workspace) router.push("/workspace/" + workspace);
        });
    }

    // Resolves with the server's acknowledgement so the dialog can stay open and show why a refusal
    // happened, instead of assuming success and closing over the error.
    function add(form) {
        return new Promise((resolve) => {
            $socket.emit("add", { form }, (ack = {}) => resolve(ack));
        });
    }
    function remove(workspace) {
        $socket.emit("remove", { workspace }, () => {});
    }

    function read() {
        return Array.from(WorkspacesMap);
    }

    function projects() {
        return data.projects;
    }

    function problems() {
        return data.problems;
    }

    function autoDiscovery() {
        return data.autoDiscovery;
    }

    function check(workspace) {
        if (!WorkspacesMap.has(workspace)) return false;
        const workspaceData = WorkspacesMap.get(workspace);
        if (!workspaceData || typeof workspaceData.tree !== "object") return false;
        return true;
    }

    function update(workspace) {
        $socket.emit("update", { workspace });
    }

    function reload(workspace) {
        $socket.emit("reload", { workspace });
    }

    function reloadAll() {
        $socket.emit("reloadAll", (ack = {}) => applyProjects(ack));
    }

    // Re-scan PROJECTSDIR only — no file rescan. Cheap enough to run whenever the user is about to
    // pick a project, so a *-project directory created after codepad started is selectable without
    // a restart.
    function scanProjects() {
        $socket.emit("scanProjects", (ack = {}) => applyProjects(ack));
    }

    function at(workspace) {
        function name() {
            return workspace;
        }
        function project() {
            if (!check(workspace)) return "?";
            return WorkspacesMap.get(workspace).project;
        }
        function tree() {
            if (!check(workspace)) return {};
            return WorkspacesMap.get(workspace).tree;
        }

        function root() {
            if (!check(workspace)) return "";
            return WorkspacesMap.get(workspace).root;
        }

        function pad() {
            if (!check(workspace)) return "";
            if (WorkspacesMap.get(workspace).pad) return WorkspacesMap.get(workspace).root + "/" + WorkspacesMap.get(workspace).pad;
            return null;
        }
        function line() {
            if (!check(workspace)) return "";
            return WorkspacesMap.get(workspace).line || null;
        }
        function open(file) {
            if (!check(workspace)) return;
            $socket.emit("open", { workspace, file });
        }
        function toggle(folder) {
            if (!check(workspace)) return;
            $socket.emit("toggle", { workspace, folder });
        }
        function selection() {
            if (!check(workspace)) return;
            return WorkspacesMap.get(workspace).selection;
        }
        function activeTab() {
            if (!check(workspace)) return "logs";
            return WorkspacesMap.get(workspace).activeTab || "logs";
        }
        function setActiveTab(tab) {
            if (!check(workspace)) return;
            $socket.emit("setActiveTab", { workspace, tab });
        }
        // Shared tile sizes in percent — { main, side }, from config/workspace-layout.json.
        function layout() {
            if (!check(workspace)) return data.defaultLayout;
            return WorkspacesMap.get(workspace).layout || data.defaultLayout;
        }
        function setLayout(layout) {
            if (!check(workspace)) return;
            $socket.emit("setLayout", { workspace, layout });
        }

        return { name, project, tree, root, pad, line, open, toggle, selection, activeTab, setActiveTab, layout, setLayout };
    }

    initWorkspace();

    return { select, add, remove, read, projects, problems, autoDiscovery, at, loading, update, reload, reloadAll, scanProjects };
    //return { select, add, remove, read, projects };
});
