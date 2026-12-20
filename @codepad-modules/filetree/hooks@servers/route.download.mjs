// @DOC Fastify route hook for /download endpoint - serves temporary files and auto-deletes after sending
// Used by filetree download RPC to serve prepared zip/file downloads to the client
import { createReadStream } from "fs";
import { lstat, unlink } from "fs/promises";
import path from "path";
import contentDisposition, { safeFilename } from "../fun/contentDisposition.mjs";

export const index = 1110;

export default async function ({ fastify }) {
    const temporaryDir = path.join(ß.RUNTIME.temporary, "download");

    fastify.get('/download', async (request, reply) => {
        const fileName = request.query.file;
        const originalName = request.query.originalName || fileName;

        if (!fileName) {
            reply.code(400).send("File name is required");
            return;
        }

        const sanitized = path.basename(fileName);
        const filePath = path.join(temporaryDir, sanitized);

        try {
            // lstat, NOT stat: stat() follows symlinks, so a link planted in the temp directory would
            // be reported as a regular file and then streamed — serving whatever it points at. The
            // preparation handler only ever creates regular files here, so anything else is refused.
            const stats = await lstat(filePath);

            if (!stats.isFile()) {
                this.error(`Refusing non-regular download artifact: ${filePath}`);
                reply.code(404).send("File not found");
                return;
            }

            const stream = createReadStream(filePath);

            // Never interpolate the raw name: a character outside Latin-1 (ő, ű) makes node:http throw
            // ERR_INVALID_CHAR. contentDisposition() emits an ASCII fallback plus RFC 5987 filename*.
            reply.header('Content-Disposition', contentDisposition(originalName));
            reply.header('Content-Length', stats.size);
            // Same hazard for the extension that is passed through as the type (e.g. "x.ő").
            const extension = path.extname(safeFilename(originalName));
            reply.type(/^[\x21-\x7e]*$/.test(extension) ? extension : 'application/octet-stream');

            stream.on('error', (err) => {
                this.error(`Error streaming file ${filePath}:`, err);
                reply.code(500).send("Error serving file");
            });

            await reply.send(stream);

            // Delete the temporary file after sending
            try {
                await unlink(filePath);
            } catch (unlinkErr) {
                this.error(`Error deleting temporary file ${filePath}:`, unlinkErr);
            }
        } catch (err) {
            this.error(`Error serving file ${filePath}:`, err);
            reply.code(500).send("Error serving file");
        }
    });
}