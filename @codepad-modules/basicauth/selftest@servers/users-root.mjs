// @DOC Regression: the users root defaults to <project root>/users, honours the USERS_DIR override only when set, no hook, init file or entry point carries the retired hard-coded root, and the boot announcement names the root, its existence and the config source.
/* global ß */
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import defaultUsersRoot from "../ß.USERS_DIR.mjs";
import announceCredentialSources from "../run@servers/announceCredentialSources.mjs";

function assert(condition, message) {
    if (!condition) throw new Error("users-root: " + message);
}

export default async function () {
    assert(typeof ß.USERS_DIR === "string" && path.isAbsolute(ß.USERS_DIR), "usersRootIsAbsolute " + ß.USERS_DIR);
    assert(defaultUsersRoot() === path.join(ß.CWD, "users"), "defaultIsProjectRootUsers");
    if (process.env.USERS_DIR) assert(ß.USERS_DIR === path.resolve(process.env.USERS_DIR), "overrideHonoured " + ß.USERS_DIR + " vs " + process.env.USERS_DIR);
    else assert(ß.USERS_DIR === path.join(ß.CWD, "users"), "defaultInEffect " + ß.USERS_DIR);

    // source-text: the retired root is not hard-coded anywhere that decides the location
    const here = path.dirname(fileURLToPath(import.meta.url));
    const files = [
        ...(await fs.readdir(path.join(here, "..", "hooks@servers"))).map((f) => path.join(here, "..", "hooks@servers", f)),
        path.join(here, "..", "ß.USERS_DIR.mjs"),
        path.join(here, "..", "..", "init-codepad", "boilerplate.mjs"),
        path.join(ß.CWD, "codepad.mjs"),
    ];
    for (const file of files) {
        const text = await fs.readFile(file, "utf8");
        assert(!text.includes("/srv/users"), "retiredRootLiteral in " + file);
    }
    const entry = await fs.readFile(path.join(ß.CWD, "codepad.mjs"), "utf8");
    assert(/process\.env\.USERS_DIR \? \{ USERS_DIR: path\.resolve\(process\.env\.USERS_DIR\) \} : \{\}/.test(entry), "entryPassesOverrideOnlyWhenSet");

    // --- boot announcement (bootstep 2000), driven with an explicit root and cwd: no global is touched --
    await fs.mkdir(ß.RUNTIME.temporary, { recursive: true });
    const base = await fs.mkdtemp(path.join(ß.RUNTIME.temporary, "cp-users-root-"));
    try {
        const lines = { msg: [], notice: [] };
        const ctx = { config: { users: { users: { alice: { sha512: "x" }, bob: { password: "y" } } } }, msg: (...a) => lines.msg.push(a.join(" ")), notice: (...a) => lines.notice.push(a.join(" ")) };
        const root = path.join(base, "users");
        let r = await announceCredentialSources.call(ctx, { root, cwd: base });
        assert(r.root === root && r.exists === false && r.configUsers === 2 && r.configAvailable === true, "announceMissingRoot " + JSON.stringify(r));
        assert(lines.msg.length === 1 && lines.msg[0].includes(root) && lines.msg[0].includes("(missing)") && lines.msg[0].includes("entries: 2"), "announceLine " + JSON.stringify(lines.msg));
        await fs.mkdir(root);
        await fs.writeFile(path.join(base, "users.json"), "{}");
        r = await announceCredentialSources.call(ctx, { root, cwd: base });
        assert(r.exists === true && lines.msg[1].includes(root) && !lines.msg[1].includes("(missing)"), "announceExistingRoot " + lines.msg[1]);
        assert(lines.notice.some((line) => line.includes(path.join(base, "users.json")) && line.includes("no longer read")), "legacyUsersJsonNoticed " + JSON.stringify(lines.notice));
        r = await announceCredentialSources.call({ ...ctx, config: {} }, { root, cwd: base });
        assert(r.configAvailable === false && r.configUsers === 0 && /unavailable/.test(lines.msg[2]), "announceUnavailableConfig " + lines.msg[2]);
    } finally {
        await fs.rm(base, { recursive: true, force: true });
    }
}
