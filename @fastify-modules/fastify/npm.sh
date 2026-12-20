npm install fastify

## Direct dependency, not merely transitive via fastify: fun/clientIp.mjs uses it to reproduce
## Fastify's exact trustProxy semantics for non-HTTP surfaces (see socketio.init.mjs).
npm install @fastify/proxy-addr

npm install @fastify/cookie
npm install @fastify/cors
npm install @fastify/multipart
npm install @fastify/static