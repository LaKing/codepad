// @DOC Fastify hook to mark /srv/ requests to use default index for static file serving
export default async function ({ fastify }) {
    fastify.addHook("onRequest", (request, reply, done) => {
        if (request.raw.url.startsWith("/srv/")) {
            request.useDefaultIndex = true;
        }
        done();
    });
}
