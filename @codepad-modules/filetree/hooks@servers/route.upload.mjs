// @DOC Fastify route hook for /upload endpoint - handles multipart file uploads to workspace directories
// Supports both single file and folder uploads, registers files in the Files store
import { promises as fs, createWriteStream, constants as fsConstants } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { pipeline } from "node:stream";
import { promisify } from "node:util";
import confineToRoot from "../fun/confineToRoot.mjs";

export const index = 1210;


const pump = promisify(pipeline);

export default async function ({ fastify }) {
    fastify.post("/upload", async (request, reply) => {
        const Workspaces = this.Workspaces;
        const Files = this.Files;
        const Projects = this.Projects;
        // Active project roots widen containment past the workspace root, so a legitimate
        // cross-project symlink stays writable while host paths do not. (audit #007)
        const roots = () => Projects.activeRoots();

        const error = (message = "Error") => {
            this.error(message);
            return reply.code(400).send({ success: false, error: message });
        };

        // Declared outside the try: a size-limit refusal surfaces as the parser's error after the loop.
        let failure = null;
        try {
            this.log("Upload ...");

            let workspace, destination, isFolder;
            // Resolved once, on the first file part: the client sends the fields before the files.
            let target = null;

            // Validate the fields and resolve where files go. Returns { Workspace, root, folderMode, dir }
            // or { failure }. The checks and messages are the ones this route always used.
            const resolveTarget = async () => {
                if (!workspace) return { failure: "Missing workspace" };
                if (!destination) return { failure: "Missing destination" };

                // Workspaces.at() returns a truthy no-op stub for unknown keys, so test the resolved
                // root instead of the stub. (audit 2026-07-02 #023)
                const Workspace = Workspaces.at(workspace);
                const root = Workspace.root();
                if (!root) return { failure: `Workspace not found: ${workspace}` };
                // Resolve+confine the client `destination` under the workspace root BEFORE any
                // write. A prefix-only startsWith(root) check (no path.resolve) is defeated by
                // "<root>/../.." traversal and by "<root>-evil" sibling prefixes. (audit #002)
                const safeDestination = confineToRoot(root, destination, roots);
                if (!safeDestination) return { failure: `Invalid destination path: ${destination}` };

                // FormData sends every value as a string: "false" is truthy, so only "true" means folder.
                const folderMode = isFolder === "true";
                if (folderMode) {
                    try {
                        await fs.mkdir(safeDestination, { recursive: true });
                    } catch {
                        return { failure: `Destination is not a valid directory: ${safeDestination}` };
                    }
                    this.ntc(`Upload Folder Workspace: ${workspace}, Destination: ${safeDestination} `);
                    return { Workspace, root, folderMode, dir: safeDestination };
                }

                // Single file: the destination is the selected folder, or the selected file's folder.
                // Nothing is created, so a mistyped entry cannot leave a stray directory behind.
                const stat = await fs.stat(safeDestination).catch(() => null);
                if (!stat) return { failure: `Destination does not exist: ${destination}` };
                const dir = stat.isDirectory() ? safeDestination : path.dirname(safeDestination);
                this.ntc(`Upload File Workspace: ${workspace}, Destination: ${dir} `);
                return { Workspace, root, folderMode, dir };
            };

            // Each file stream MUST be consumed inside this loop: the multipart iterator neither yields the
            // next part nor finishes until the current file has been read, so collecting the streams to
            // write after the loop deadlocked every upload.
            for await (const part of request.parts()) {
                if (part.type === "field") {
                    if (part.fieldname === "workspace") workspace = part.value;
                    if (part.fieldname === "destination") destination = part.value;
                    if (part.fieldname === "isFolder") isFolder = part.value;
                    continue;
                }
                if (part.type !== "file") continue;

                if (!failure && !target) {
                    target = await resolveTarget();
                    if (target.failure) failure = target.failure;
                }

                let filePath = null;
                if (!failure) {
                    const filename = part.filename;
                    // The multipart `filename` is untrusted; it is joined onto the target directory, so a
                    // "../../.." filename escapes the root even when destination is legitimate. Re-confine the
                    // per-file target under root. (audit #002 vector b)
                    const plain = filename && filename !== "." && filename !== ".." && path.basename(filename) === filename;
                    if (target.folderMode ? filename : plain) filePath = confineToRoot(target.root, path.join(target.dir, filename), roots);
                    if (!filePath) failure = `Invalid file path: ${filename}`;
                }

                // An existing file the account may not write stays refused, as when the route wrote in place.
                const existing = filePath && !failure ? await fs.stat(filePath).catch(() => null) : null;
                if (existing && (await fs.access(filePath, fsConstants.W_OK).then(() => false, () => true))) failure = `Destination file is read-only: ${filePath}`;

                if (failure) {
                    // Drain the rejected file so the request can still complete and be answered.
                    part.file.resume();
                    continue;
                }

                if (target.folderMode) await fs.mkdir(path.dirname(filePath), { recursive: true });
                // Write beside the target and rename over it only once the whole file arrived: a failed upload
                // removes only its own temp file and never touches an existing file of that name. The temp is a
                // sibling of the confined target, so it stays inside the same confined directory.
                // The temp name does not embed the original, so a valid name near the filesystem's length limit
                // still fits.
                const tempPath = path.join(path.dirname(filePath), `.upload-${randomUUID()}`);
                try {
                    await pump(part.file, createWriteStream(tempPath, { flags: "wx" }));
                    // A file cut at the size limit still ends normally (the parser only marks it truncated), so
                    // the stream finishing does not mean the whole file arrived.
                    if (part.file.truncated) {
                        await fs.rm(tempPath, { force: true });
                        failure = `File too large: ${part.filename}`;
                        continue;
                    }
                    if (existing) await fs.chmod(tempPath, existing.mode & 0o7777);
                    await fs.rename(tempPath, filePath);
                } catch (err) {
                    await fs.rm(tempPath, { force: true });
                    throw err;
                }
                this.log(`File saved: ${filePath}`);
                await Files.createFile({
                    project: target.Workspace.project(),
                    directory: path.dirname(filePath),
                    filename: path.basename(filePath),
                });
                this.log(`File registered: ${filePath}`);
            }

            // A request without file parts still gets its fields validated.
            if (!failure && !target) failure = (await resolveTarget()).failure;
            if (failure) return error(failure);

            // TODO go over the module
            ß.io.emit("workspaces:store:update", { workspaces: Workspaces.read() });

            return reply.send({ success: true });
        } catch (err) {
            // The parser reports the size limit after the truncated file: a client-side refusal, not a fault.
            if (failure || err?.code === "FST_REQ_FILE_TOO_LARGE") return error(failure || "File too large");
            đ(err);
            return error("Upload failed at processing files.");
        }
    });
}
