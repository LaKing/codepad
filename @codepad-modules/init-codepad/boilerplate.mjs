// @DOC Boilerplate configuration for codepad - sets server port, disables multilanguage
// Note: USE_SESSION_STORE is set per-thread in codepad-thread/threads.mjs.
// The users root is no longer set here: ß.USERS_DIR defaults to <project root>/users
// (@codepad-modules/basicauth/ß.USERS_DIR.mjs) and an instance overrides it with USERS_DIR in .env.
export default function() {
  return {
    USE_MULTILANGUAGE : false,
    SERVER_PORT: 9001
  }
}
