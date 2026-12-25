// @DOC Serves documentation HTML and MD
//import fs from "fs/promises";
//import path from "path";

export const index = 7981;
export default async function ({ fastify }) {
    fastify.get("/documentation.html", async (request, reply) => {
        // Internal docs — logged-in users only. On thread-access threads requireUser already
        // gates this; on public threads (e.g. landingpage) this is the actual guard.
        if (!request.session?.user_id) return reply.code(307).redirect(`https://login.${ß.HOSTNAME}${ß.PUBLIC_PORT_SUFFIX}`);
        const { html } = await this.run.readDocumentation({ lang: "en", tag: "DOC" });
        return reply.type("text/html").send(html);
    });
    fastify.get("/documentation.md", async (request, reply) => {
        if (!request.session?.user_id) return reply.code(307).redirect(`https://login.${ß.HOSTNAME}${ß.PUBLIC_PORT_SUFFIX}`);
        const { md } = await this.run.readDocumentation({ lang: "en", tag: "DOC" });
        return reply.type("text/markdown; charset=utf-8").send(md);
    });
}
