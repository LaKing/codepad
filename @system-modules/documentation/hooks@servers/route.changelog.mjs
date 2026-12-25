// @DOC Serves the framework changelog as /changelog.txt with the version
import { lazyContent } from "../include/lazyContent.mjs";

export const index = 7980;
export default async function ({ fastify }) {
    // The COMPOSED version (framework + application component when there is
    // one) — the same string the boot line and the deploy banners print.
    const version = ß.BUILD_VERSION;

    // Read lazily, on the first logged-in request per thread, then kept: the directory holds every entry ever written,
    // and the text is the build's history, not a live feed (a restart follows every deployment anyway). Reading it at
    // boot cost every servers thread seconds inside the fastify step. A failed read is logged, answered with 500 and
    // retried on the next request; a missing directory is no failure, it reads as "" (run/readFrameworkChangelog.mjs,
    // which returns the error as a value so this line is its only report).
    const changelog = lazyContent(async () => {
        const { text, error } = await this.run.readFrameworkChangelog();
        if (error) {
            this.error(`The framework changelog could not be read: ${error.message}`);
            throw error;
        }
        return text;
    });

    fastify.get("/changelog.txt", async (request, reply) => {
        // Internal changelog — logged-in users only (the actual guard on public threads).
        if (!request.session?.user_id) return reply.code(307).redirect(`https://login.${ß.HOSTNAME}${ß.PUBLIC_PORT_SUFFIX}`);
        let content;
        try {
            content = await changelog();
        } catch {
            return reply.code(500).type("text/plain").send("The changelog could not be read.");
        }
        return (
            reply
                .type("text/plain")
                .header("Cache-Control", "no-cache")
                // The version string carries no trailing newline, so the separator is explicit —
                // otherwise the banner and the first changelog line run together.
                .send("Project " + ß.NAME + " version " + version + "\n\n" + content)
        );
    });
}
