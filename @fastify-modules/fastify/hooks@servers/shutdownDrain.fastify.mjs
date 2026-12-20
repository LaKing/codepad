// @DOC Shutdown drain phase: wait for in-flight HTTP responses up to the handler budget, then close whatever is still open and hand it back as `pending`.
import { drainConnections } from "../include/shutdown.mjs";
export default async function shutdownDrainFastify({ remainingMs }) {
    return drainConnections(this.fastify, remainingMs());
}
