npm install tr46

npm install @fastify/cookie
## Held on 11.1.5: from 11.1.6 (the fix of the logout race GHSA-2hw7-jxfh-4rm3) the signed cookie carries a store id AND a session id, and the store must implement an atomic
## compareAndSet. Our revocation, handoff, socket identity and duplicate-cookie selection use the cookie value as the
## store key, so the newer release needs all of them changed together.
npm install @fastify/session@11.1.5
npm install connect-mongo

npm install @mgcrea/fastify-session-sodium-crypto
