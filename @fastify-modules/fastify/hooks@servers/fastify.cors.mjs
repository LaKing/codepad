// @DOC Registers CORS configuration for Fastify
import fastifyCors from "@fastify/cors";
export const index = 10;
export default async function ({ fastify }) {
    // Shared allowlist (apex + servers subdomains × portless/:port/:9000). Single source
    // of truth — the WebSocket CORS (socketio) uses the same ß.fun.fastify.corsOrigins().
    await fastify.register(fastifyCors, {
        origin: this.fun.corsOrigins(),
        credentials: true,
        methods: ['GET', 'PUT', 'POST', 'DELETE', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'X-CSRF-Token'],
    });
}
