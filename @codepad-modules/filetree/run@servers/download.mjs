// @DOC RPC handler to prepare file/folder for download - creates temp copy or zip archive
// Returns downloadUrl pointing to the /download route for the prepared file
import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import confineToRoot from "../fun/confineToRoot.mjs";
import { ZipArchive } from "archiver";
import { createWriteStream } from "fs";

const temporaryDir = path.join(ß.RUNTIME.temporary, "download");

// Ensure the temporary directory exists
fs.mkdir(temporaryDir, { recursive: true });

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
    //const Files = this.Files;

    entry = path.resolve(entry);
    const Workspace = Workspaces.at(workspace);
    const root = Workspace.root();

    // The shared canonical guard, not a lexical prefix test: a bare startsWith accepts an
    // in-root symlink to an external directory, which every subsequent fs call then follows.
    const safeEntry = confineToRoot(root, entry, roots);
    if (!safeEntry) return error("Files must be in the current project.");
    entry = safeEntry;

    try {
        const stats = await fs.stat(entry);
        const isFolder = stats.isDirectory();
        const originalName = path.basename(entry);

        if (isFolder) {
            // Create a zip file for folders
            // Random, not timestamp-derived: a predictable name in a shared temp dir is guessable
            // by another authenticated user before the owner fetches it.
            const zipFileName = `${randomUUID()}.zip`;
            const zipPath = path.join(temporaryDir, zipFileName);
            const output = createWriteStream(zipPath);
            const archive = new ZipArchive({ zlib: { level: 9 } });

            archive.pipe(output);

            return new Promise((resolve, reject) => {
                output.on("close", () => {
                    resolve({
                        downloadUrl: `/download?file=${encodeURIComponent(zipFileName)}&originalName=${encodeURIComponent(originalName + ".zip")}`,
                    });
                });

                archive.on("error", (err) => {
                    reject(error("Zip creation error: " + err.message));
                });

                archive.directory(entry, false);
                archive.finalize();
            });
        } else {
            // SNAPSHOT the file — never publish a symlink to it.
            //
            // This used to `symlink(entry, temp)` because it is instant and copy-free. But the /download
            // route then stat()ed and streamed through that link, and the attacker controls the delay
            // between preparing a download and fetching it: select an in-root symlink to an allowed
            // file, prepare (confinement passes), repoint the symlink at /etc/shadow, then fetch. The
            // route happily served the external file. That is not the narrow check-to-syscall window
            // documented on confineToRoot — it is an unbounded one.
            //
            // So: re-validate, OPEN the source immediately, and copy from that descriptor. Once open,
            // the fd is bound to the inode; repointing the path afterwards cannot change what is read.
            if (!confineToRoot(root, entry, roots)) return error("Files must be in the current project.");

            const handle = await fs.open(entry, "r");
            try {
                // The fd must be a regular file. A directory, FIFO or device reached through a link
                // would otherwise be streamed to the client.
                const opened = await handle.stat();
                if (!opened.isFile()) return error("Only regular files can be downloaded.");

                // Random name, exclusive create: no collision with a concurrent preparation, and not
                // guessable by another user before the owner fetches it.
                const tempFileName = randomUUID();
                const tempFilePath = path.join(temporaryDir, tempFileName);
                const destination = await fs.open(tempFilePath, "wx", 0o600);
                try {
                    await destination.writeFile(handle.createReadStream({ autoClose: false }));
                } finally {
                    await destination.close();
                }

                return {
                    downloadUrl: `/download?file=${encodeURIComponent(tempFileName)}&originalName=${encodeURIComponent(originalName)}`,
                };
            } finally {
                await handle.close();
            }
        }
    } catch (err) {
        return error("Download error: " + err.message);
    }
}
