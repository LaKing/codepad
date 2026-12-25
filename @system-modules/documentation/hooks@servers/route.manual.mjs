// @DOC Serves the stored manual HTML per language; 404 while no full production release has built it
import { promises as fs } from "node:fs";
import { hasManual, manualFile } from "../include/manualStore.mjs";

export const index = 7982;
export default async function ({ fastify }) {
    for (const lang of Object.keys(ß.LANGUAGES)) {
        // Decision: read the file the release stored (include/manualStore.mjs) on each request, never extract here: the
        // extraction walks every module and took seconds per language. Reading per request also means a later full
        // release is served without any cache to drop.
        const file = manualFile(this.manualDirectory, lang);
        fastify.get("/manual-" + lang + ".html", async (request, reply) => {
            // Internal manual — logged-in users only (the actual guard on public threads).
            if (!request.session?.user_id) return reply.code(307).redirect(`https://login.${ß.HOSTNAME}${ß.PUBLIC_PORT_SUFFIX}`);
            // Only a regular file is a stored manual. A missing path, a directory, a symlink loop or any stat or read failure
            // (the file replaced between the stat and the read included) answers the same plain 404, never a 500.
            const missing = () => reply.code(404).type("text/plain").send("No manual is stored here: the manual is built by a full production release.");
            if (!hasManual(this.manualDirectory, lang)) return missing();
            let html;
            try {
                html = await fs.readFile(file, "utf8");
            } catch {
                return missing();
            }
            return reply.type("text/html").send(html);
        });
    }
}
