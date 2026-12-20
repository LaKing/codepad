// @DOC Fastify route for /preview endpoint - serves project files inline for preview (images, videos, etc.)
import { createReadStream } from "fs";
import { stat } from "fs/promises";
import path from "path";

export const index = 1111;

export default async function ({ fastify }) {
    const Projects = this.Projects;
    const Files = this.Files;
    // Resolved PER OPERATION, never captured: projects are discovered at runtime, so a snapshot
    // taken when this route was registered goes stale the moment one appears — the project would
    // be pickable and its tree would render, yet every operation here would reject its files
    // until the thread restarted. activeRoots() also excludes projects that failed to
    // activate, which must not confer filesystem authority.
    const roots = () => Projects.activeRoots();

    fastify.get("/preview", async (request, reply) => {
        const filePath = request.query.file;
        if (!filePath) return reply.code(400).send("file parameter is required");
        if (!Files.validatePath(filePath, roots)) return reply.code(403).send("Access denied");

        try {
            const stats = await stat(filePath);
            if (!stats.isFile()) return reply.code(404).send("Not found");

            const stream = createReadStream(filePath);
            reply.header("Content-Length", stats.size);
            reply.header("Content-Disposition", "inline");
            reply.type(path.extname(filePath));
            return reply.send(stream);
        } catch {
            return reply.code(404).send("Not found");
        }
    });
}
