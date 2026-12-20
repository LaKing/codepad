// @DOC Users root for the userdir credential source: <project root>/users by default (ß.CWD + "users"); overridable per instance with USERS_DIR in .env (passed through codepad.mjs), never hard-coded elsewhere
/* global ß */
import path from "node:path";

export default () => path.join(ß.CWD, "users");
