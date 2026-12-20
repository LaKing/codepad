// @DOC RPC handler to paste clipboard content as a new file in the workspace
// Writes content to the specified entry path and registers it in the Files store
import { promises as fs } from "node:fs";
import path from "node:path";
import confineToRoot from "../fun/confineToRoot.mjs";

export default async function ({ workspace, entry, clipboardContent }) {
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

    let content = clipboardContent;

    const Workspace = Workspaces.at(workspace);
    const root = Workspace.root();
    entry = path.resolve(entry);
    const project = Workspace.project();

    // The shared canonical guard, not a lexical prefix test: a bare startsWith accepts an
    // in-root symlink to an external directory, which every subsequent fs call then follows.
    const safeEntry = confineToRoot(root, entry, roots);
    if (!safeEntry) return error("Files must be in the current project.");
    entry = safeEntry;
  
    const { err } = await this.write({ file: entry, content });
	if (err) return error(err);

    const directory = path.dirname(entry);
    const filename = path.basename(entry);
    await Files.createFile({ project, directory, filename });

    Workspace.open(path.relative(root, entry));
    ß.io.emit("workspaces:store:update", { workspaces: Workspaces.read() });

    return {};
}
