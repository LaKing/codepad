// @DOC Socket handler for SearchReplace - provides search (filename+content), open, altopen, and replace operations
export default async function ({ _id, sid, lang }) {
    const Workspaces = this.Workspaces;
    return {
        on: () => ({
            search: async ({ workspace, search }) => {
                // Resolve the search root SERVER-side from the workspace name — never accept a
                // client-supplied filesystem path as grep's cwd (that was arbitrary whole-box
                // content disclosure). Mirrors the sibling open/altopen ops which already take a
                // workspace name. (audit 2026-07-02 #008)
                const root = Workspaces.at(workspace)?.root();
                if (!root) return { filenames: [], contents: [], failures: ["unknown workspace"] };
                const { filenames, failures: filenameFailures } = await this.run.filenamesearch({ root, search });
                const { contents, failures: contentFailures } = await this.run.contentsearch({ root, search });
                return { filenames, contents, failures: [...filenameFailures, ...contentFailures] };
            },
            open: ({ workspace, file, line }) => {
                const Workspace = Workspaces.at(workspace);
                Workspace.open(file, line);
                ß.io.emit("workspaces:store:update", { workspace: { [workspace]: Workspace.read() } });
            },
            altopen: ({ workspace, file, line }) => {
                const Workspace = Workspaces.at(workspace);
                const url = Workspace.root() + "/" + file + "?line=" + line;
                return { url };
            },
            replace: async ({ workspace, file, search, replace }) => {
                // Derive the root SERVER-side from the workspace name — never trust a client `root`
                // as the write base (same lens as the `search` op). (audit 2026-07-02 #008/#014)
                const root = Workspaces.at(workspace)?.root();
                if (!root) return { err: "unknown workspace" };
                return this.run.replace({ root, file, search, replace });
            },
        }),
    };
}
