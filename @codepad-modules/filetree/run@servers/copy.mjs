// @DOC RPC handler to copy selected file/directory to a new location within the workspace
// Handles recursive directory copy and registers all new files in the Files store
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
    // `entry` (destination) and the stored selection are both client-controlled. (audit #003)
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
            // Copy file
            const directory = path.dirname(destination);
            const filename = path.basename(destination);
            await fs.mkdir(directory, { recursive: true });
            await fs.copyFile(source, destination);
            await Files.createFile({ project, directory, filename });
            Workspace.open(path.relative(root, destination));
            ß.io.emit("workspaces:store:update", { workspaces: Workspaces.read() });
            return {};
        }
        if (sourceStat.isDirectory()) {
            // Copy directory recursively
            await fs.cp(source, destination, { recursive: true });
            await Files.createDirectory({ project, directory: destination });

            // Recursively update Files for all contents of the copied directory
            const updateFilesRecursively = async (dir) => {
                const entries = await fs.readdir(dir, { withFileTypes: true });
                for (const entry of entries) {
                    const fullPath = path.join(dir, entry.name);
                    if (entry.isDirectory()) {
                        await Files.createDirectory({ project, directory: fullPath });
                        await updateFilesRecursively(fullPath);
                    } else if (entry.isFile()) {
                        await Files.createFile({ project, directory: dir, filename: entry.name });
                    }
                }
            };
            await updateFilesRecursively(destination);
            Workspace.toggle(path.relative(root, destination));
            ß.io.emit("workspaces:store:update", { workspaces: Workspaces.read() });
            return {};
        }

        return error("Source is neither a file nor a directory.");
    } catch (err) {
        đ(err);
        return error("Could not copy. " + err.message);
    }
}
