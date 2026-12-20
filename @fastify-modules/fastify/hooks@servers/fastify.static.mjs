// @DOC Registers static file serving for Fastify
import path from "path";

import fastifyStatic from "@fastify/static";

export const index = 20;

export default async function ({ fastify }) {
    // Register the static plugin without automatic serving
    fastify.register(fastifyStatic, {
        root: path.resolve("./"),
        serve: false, // We'll handle serving manually
    });
}