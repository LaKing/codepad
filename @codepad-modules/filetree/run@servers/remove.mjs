// @DOC RPC handler to remove the selected file/directory from the workspace
// Handles recursive directory deletion, removes from Files store, clears selection
import { promises as fs } from "node:fs";
import path from "node:path";
import confineToRoot from "../fun/confineToRoot.mjs";

export default async function ({ workspace }) {
    const error = (err) => {
        this.error(err);
        return { err };
    };

    const Projects = this.Projects;
    // Active project roots widen containment past the workspace root, so a legitimate
    // cross-project symlink stays operable while host paths do not. (audit #007)
    const roots = () => Projects.activeRoots();
    const Workspaces = this.Workspaces;
    const Files = this.Files;

    const Workspace = Workspaces.at(workspace);
    const selection = Workspace.selection();
    const root = Workspace.root();
    const project = Workspace.project();
    const item = Object.values(selection).pop();

    // Confine the deletion target under the workspace root before any fs access —
    // the selection is client-controlled and this is the most destructive handler
    // (recursive rm). Reject anything that resolves outside root. (audit #004)
    const source = confineToRoot(root, item, roots);
    if (!source) return error("Selection is outside the project.");

    try {
        // Check if source exists
        await fs.access(source);

        const sourceStat = await fs.stat(source);

        if (sourceStat.isFile()) {
            // Re-validate immediately before the destructive call. Validation and the fs call are
            // separate syscalls, so a component swapped for a symlink in between would not have been
            // caught by the check above. This narrows the TOCTOU window to the gap below; closing it
            // entirely needs O_NOFOLLOW / fd-relative removal.
            if (!confineToRoot(root, source, roots)) return error("Selection is outside the project.");
            await fs.unlink(source);
            const directory = path.dirname(source);
            const filename = path.basename(source);
            await Files.deleteFile({ project, directory, filename });
        } else if (sourceStat.isDirectory()) {
            // Recursively remove entries from Files for all contents of the removed directory
            const removeFilesRecursively = async (dir) => {
                const entries = await fs.readdir(dir, { withFileTypes: true });
                for (const entry of entries) {
                    const fullPath = path.join(dir, entry.name);
                    if (entry.isDirectory()) {
                        await removeFilesRecursively(fullPath);
                        await Files.deleteDirectory({ project, directory: fullPath });
                    } else if (entry.isFile()) {
                        await Files.deleteFile({ project, directory: dir, filename: entry.name });
                    }
                }
            };
            await removeFilesRecursively(source);
            await Files.deleteDirectory({ project, directory: source });
            // Re-validate immediately before the recursive delete — the most destructive call in the
            // module, and the one whose target had the longest time to change under it.
            if (!confineToRoot(root, source, roots)) return error("Selection is outside the project.");
            await fs.rm(source, { recursive: true, force: true });
        } else {
            return error("Source is neither a file nor a directory.");
        }

        // Clear the selection and update the workspace
        Workspace.selection(null);
        Workspace.delete(item);
        ß.io.emit("workspaces:store:update", { workspaces: Workspaces.read() });
        return {};
    } catch (err) {
        đ(err);
        return error("Could not remove. " + err.message);
    }
}
