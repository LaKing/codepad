// @DOC RPC handler to rename/move the selected file/directory to a new location
// Updates Files store entries for both old and new paths, handles recursive directory renames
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
    // cross-project symlink stays operable while host paths do not. (audit #007)
    const roots = () => Projects.activeRoots();
    const Workspaces = this.Workspaces;
    const Files = this.Files;

    const Workspace = Workspaces.at(workspace);
    const selection = Workspace.selection();
    const root = Workspace.root();
    const project = Workspace.project();

    // Confine both endpoints under the workspace root before any fs access.
    // `entry` (destination) and the stored selection are both client-controlled. (audit #006)
    const destination = confineToRoot(root, entry, roots);
    if (!destination) return error("Destination must be in the current project.");
    const source = confineToRoot(root, Object.values(selection).pop(), roots);
    if (!source) return error("Source must be in the current project.");

    try {
        // Check if source exists
        await fs.access(source);

        // Check if destination already exists
        try {
            await fs.access(destination);
            return error("Destination already exists. " + destination);
        } catch {
            // Destination doesn't exist, which is what we want
        }

        const sourceStat = await fs.stat(source);

        if (sourceStat.isFile()) {
            // Rename file
            const oldDirectory = path.dirname(source);
            const oldFilename = path.basename(source);
            const newDirectory = path.dirname(destination);
            const newFilename = path.basename(destination);
            await fs.mkdir(newDirectory, { recursive: true });
            await fs.rename(source, destination);
            await Files.deleteFile({ project, directory: oldDirectory, filename: oldFilename });
            await Files.createFile({ project, directory: newDirectory, filename: newFilename });
            Workspace.open(path.relative(root, destination));
            ß.io.emit("workspaces:store:update", { workspaces: Workspaces.read() });
            return {};
        }


        if (sourceStat.isDirectory()) {
            // Rename directory
            await fs.rename(source, destination);
            await Files.deleteDirectory({ project, directory: source });
            await Files.createDirectory({ project, directory: destination });

            // Recursively update Files for all contents of the renamed directory
            const updateFilesRecursively = async (oldDir, newDir) => {
                const entries = await fs.readdir(newDir, { withFileTypes: true });
                for (const entry of entries) {
                    const oldPath = path.join(oldDir, entry.name);
                    const newPath = path.join(newDir, entry.name);
                    if (entry.isDirectory()) {
                        await Files.deleteDirectory({ project, directory: oldPath });
                        await Files.createDirectory({ project, directory: newPath });
                        await updateFilesRecursively(oldPath, newPath);
                    } else if (entry.isFile()) {
                        await Files.deleteFile({ project, directory: oldDir, filename: entry.name });
                        await Files.createFile({ project, directory: newDir, filename: entry.name });
                    }
                }
            };
            await updateFilesRecursively(source, destination);

            // Clean old folder and its children from workspace subdirs, add new folder
            const oldRel = path.relative(root, source);
            const newRel = path.relative(root, destination);
            Workspace.delete(oldRel);
            Workspace.toggle(newRel);
            ß.io.emit("workspaces:store:update", { workspaces: Workspaces.read() });
            return {};
        }

        return error("Could not rename, not a file or directory. ");
    } catch (err) {
        đ(err);
        return error("Could not rename. " + err.message);
    }
}
