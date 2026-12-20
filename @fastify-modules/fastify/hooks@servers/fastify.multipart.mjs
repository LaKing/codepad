// @DOC Registers multipart form handling for Fastify (shared with run@servers/createInjectable via include/multipart.mjs)
import registerMultipart from "../include/multipart.mjs";

export const index = 30;

export default async function ({ fastify }) {
    registerMultipart(fastify);
}
