// @DOC Conservative backend proxy trust; deployment-owned upstream addresses must be explicit instance configuration.
export default function () {
    return { file: "fastify-options.json", defaults: { trustProxy: ["127.0.0.1", "::1"] } };
}
