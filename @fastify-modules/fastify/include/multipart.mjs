// @DOC The one multipart registration: the servers thread's `fastify` hook and `run@servers/createInjectable`
// both call it, so an inject-based selftest parses multipart exactly as production does.
import multipart from "@fastify/multipart";

export default function registerMultipart(fastify) {
    return fastify.register(multipart);
}
