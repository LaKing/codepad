// @DOC True when this INSTANCE runs in development mode — a property of the instance, never of the host
// NO CONSUMER beyond the selftest tester@dev/instance-mode, which pins that it equals ß.DEV: nothing else in the framework or the applications reads ß.DEVELOPMENT_HOSTNAME. It stays published on purpose; drop this line with the first caller.
/* @DOC
Despite the name, the answer is the instance's run mode, not a property of the host: a
hostname cannot tell a production instance from a development one when both run in the
same container. Run mode is per-instance and its sole authority is the unit's `NODE_ENV`,
captured in `@boilerplate/core/unit-mode.mjs` before any entry file can touch it, so this
answers from `ß.DEV`, exactly like `ß.PROD` and `ß.MODE`.

`ß.DEVELOPMENT_HOST` in an entry config is not read; an entry declaring it is harmless and ignored.
*/
export default () => Boolean(ß.DEV);
