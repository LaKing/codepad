# init-codepad - boilerplate deployment config for codepad

Supplies the codepad application's boilerplate constants: disables multilanguage and sets `SERVER_PORT` (9001).

Note: the session store is configured per-thread in `codepad-thread/threads.mjs`, not here. The users root
(`ß.USERS_DIR`) is not set here either: it defaults to `<project root>/users` in
`@codepad-modules/basicauth/ß.USERS_DIR.mjs`, and an instance relocates it with `USERS_DIR=<absolute path>`
in its `.env` (see `@codepad-modules/basicauth/module.md`, Users root and Migration).
