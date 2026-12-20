// @DOC RPC handler to create a new directory in the workspace
// Creates directory recursively, registers in Files store, toggles open in workspace
import { promises as fs } from "node:fs";
import path from "node:path";
import confineToRoot from "../fun/confineToRoot.mjs";

export default async function ({ workspace, entry }) {
    const error = (err) => {
        this.error(err);
        return { err };
    };

    const Projects = this.Projects;
    // Active project roots widen containment past the workspace root, so a legitimate
    // cross-project symlink stays usable while host paths do not. (audit #007)
    const roots = () => Projects.activeRoots();
    const Workspaces = this.Workspaces;
    const Files = this.Files;

    entry = path.resolve(entry);
    const Workspace = Workspaces.at(workspace);
    const root = Workspace.root();
    const project = Workspace.project();

    // The shared canonical guard, not a lexical prefix test: a bare startsWith accepts an
    // in-root symlink to an external directory, which every subsequent fs call then follows.
    const safeEntry = confineToRoot(root, entry, roots);
    if (!safeEntry) return error("New directories must be in the current project.");
    entry = safeEntry;

    try {
        try {
            await fs.access(entry);
            return error("Entry exists. " + entry);
        } catch {
            // If access throws an error, the directory does not exist, proceed with creation
            await fs.mkdir(entry, { recursive: true });
        }
    } catch (err) {
        đ(err);
        return error("Could not create directory. " + entry);
    }

    await Files.createDirectory({ project, directory: entry });
    Workspace.toggle(path.relative(root, entry));
    ß.io.emit("workspaces:store:update", { workspaces: Workspaces.read() });
    return {};
}
