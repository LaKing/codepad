// @DOC Boot-time announcement of the credential sources: the resolved users root and whether it exists, the number of config/users.json entries, and migration hints for the retired defaults (/srv/users root, project-root users.json)
import fs from "node:fs/promises";
import path from "node:path";

const LEGACY_USERS_ROOT = "/srv/users";

async function isDirectory(target) {
    try {
        return (await fs.stat(target)).isDirectory();
    } catch {
        return false;
    }
}

// `root` and `cwd` default to the live constants; the selftest passes explicit temp paths so no global is touched.
export default async function announceCredentialSources({ root = ß.USERS_DIR, cwd = ß.CWD } = {}) {
    const source = this.config?.users;
    const configAvailable = source !== undefined;
    const configUsers = Object.keys(source?.users || {}).length;
    const exists = typeof root === "string" && (await isDirectory(root));
    this.msg("credential sources: users root " + root + (exists ? "" : " (missing)") + ", config/users.json entries: " + (configAvailable ? configUsers : "unavailable (definition refused at boot, see the config loader line)"));

    if (!exists && root !== LEGACY_USERS_ROOT && (await isDirectory(LEGACY_USERS_ROOT))) {
        this.notice("users root " + root + " does not exist but the previous default " + LEGACY_USERS_ROOT + " does: set USERS_DIR=" + LEGACY_USERS_ROOT + " in .env, or symlink " + root + " -> " + LEGACY_USERS_ROOT + " (see @codepad-modules/basicauth/module.md, Migration)");
    }

    const legacyFile = path.join(cwd, "users.json");
    try {
        await fs.access(legacyFile);
        this.notice(legacyFile + " is no longer read; move its entries into config/users.json (see @codepad-modules/basicauth/module.md)");
    } catch {
        /* no legacy file */
    }
    return { root, exists, configUsers, configAvailable };
}
