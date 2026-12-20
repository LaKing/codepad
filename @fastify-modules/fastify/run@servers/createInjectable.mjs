// @DOC A fresh, never-listening Fastify instance with multipart registered exactly as on the servers thread
// (include/multipart.mjs), for selftests that drive a module's real route hook through `inject()`.
// It carries none of the thread's other plugins or hooks (session, CSRF, auth); the caller closes it.
import Fastify from "fastify";
import registerMultipart from "../include/multipart.mjs";

export default async function createInjectable(options = {}) {
    const app = Fastify(options);
    registerMultipart(app);
    return app;
}
