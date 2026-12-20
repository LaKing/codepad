// @DOC Regression: the userdir credential source — .hash success/failure, .password materialisation, empty-password refusal, lexical username rejection, and the symlink-escape guarantees (user directory, .hash and .password symlinks refused; root-level symlink allowed).
// Safe on a live thread: randomized mkdtemp roots, nothing outside them is touched, all removed at the end.
/* global ß */
import fs from "node:fs/promises";
import path from "node:path";
import sha512Hex, * as helpers from "../fun/credentials.mjs";
import verifyCredentials from "../run@servers/verifyCredentials.mjs";

function assert(condition, message) {
    if (!condition) throw new Error("credentials-userdir: " + message);
}

function context() {
    const credentials = (...args) => sha512Hex(...args);
    Object.assign(credentials, helpers);
    const lines = [];
    return { fun: { credentials }, config: { users: { users: {} } }, ntc: (...a) => lines.push(a.join(" ")), msg: () => {}, lines };
}

async function exists(target) {
    try { await fs.lstat(target); return true; } catch { return false; }
}

export default async function () {
    await fs.mkdir(ß.RUNTIME.temporary, { recursive: true });
    const base = await fs.mkdtemp(path.join(ß.RUNTIME.temporary, "cp-cred-userdir-"));
    const ctx = context();
    const verify = (username, password, usersDir) => verifyCredentials.call(ctx, { username, password, usersDir });
    try {
        const root = path.join(base, "users");
        const outside = path.join(base, "outside");
        await fs.mkdir(path.join(root, "alice"), { recursive: true });
        await fs.mkdir(path.join(root, "empty"), { recursive: true });
        await fs.mkdir(path.join(outside, "victim"), { recursive: true });
        await fs.writeFile(path.join(root, "alice", ".hash"), sha512Hex("s3cret") + "\n", { mode: 0o600 });
        await fs.writeFile(path.join(outside, "victim", ".hash"), sha512Hex("victim") + "\n", { mode: 0o600 });
        await fs.writeFile(path.join(outside, "victim", ".password"), "victim\n", { mode: 0o600 });
        await fs.writeFile(path.join(outside, "sibling.hash"), sha512Hex("sibling") + "\n", { mode: 0o600 });

        // --- .hash verification ---------------------------------------------------------------------
        let r = await verify("alice", "s3cret", root);
        assert(r.ok === true && r.username === "alice" && r.source === "userdir", "hashSuccess " + JSON.stringify(r));
        r = await verify("alice", "wrong", root);
        assert(r.ok === false && r.reason === "bad-password", "wrongPassword " + JSON.stringify(r));
        r = await verify("nobody", "s3cret", root);
        assert(r.ok === false && r.reason === "unknown-user", "unknownUser " + JSON.stringify(r));
        r = await verify("empty", "s3cret", root);
        assert(r.ok === false && r.reason === "no-credential", "dirWithoutCredential " + JSON.stringify(r));
        r = await verify("alice", "s3cret", path.join(base, "missing-root"));
        assert(r.ok === false && r.reason === "users-root-missing", "missingRoot " + JSON.stringify(r));

        // a bcrypt-looking .hash is never consulted as bcrypt: it is unusable
        await fs.mkdir(path.join(root, "legacy"));
        await fs.writeFile(path.join(root, "legacy", ".hash"), "$2b$10$abcdefghijklmnopqrstuuAbCdEfGhIjKlMnOpQrStUvWxYz012345\n");
        r = await verify("legacy", "anything", root);
        assert(r.ok === false && r.reason === "credential-unusable", "bcryptFormatUnusable " + JSON.stringify(r));

        // --- .password materialisation -------------------------------------------------------------
        await fs.mkdir(path.join(root, "bob"));
        await fs.writeFile(path.join(root, "bob", ".password"), "bob pass\n", { mode: 0o600 });
        r = await verify("bob", "bob pass", root);
        assert(r.ok === true && r.source === "userdir", "passwordOnlySuccess " + JSON.stringify(r));
        assert(!(await exists(path.join(root, "bob", ".password"))), "passwordFileConsumed");
        const hashStat = await fs.stat(path.join(root, "bob", ".hash"));
        assert((hashStat.mode & 0o777) === 0o600, "materialisedHashIs0600 " + (hashStat.mode & 0o777).toString(8));
        assert((await fs.readFile(path.join(root, "bob", ".hash"), "utf8")).trim() === sha512Hex("bob pass"), "materialisedHashIsSha512");
        r = await verify("bob", "bob pass", root);
        assert(r.ok === true, "materialisedHashVerifiesAfterwards");
        assert((await fs.readdir(path.join(root, "bob"))).every((name) => !name.endsWith(".tmp")), "noTempFileLeftBehind");

        // both present and disagreeing: .password wins and overwrites .hash
        await fs.writeFile(path.join(root, "bob", ".password"), "new pass", { mode: 0o600 });
        r = await verify("bob", "bob pass", root);
        assert(r.ok === false && r.reason === "bad-password", "oldPasswordRefusedAfterReset");
        assert(!(await exists(path.join(root, "bob", ".password"))), "resetPasswordConsumed");
        r = await verify("bob", "new pass", root);
        assert(r.ok === true, "newPasswordAdmits");

        // an empty submitted password never reaches a source; an empty .password is an operator mistake,
        // not a credential: refused, left in place, no .hash written
        await fs.mkdir(path.join(root, "gina"));
        await fs.writeFile(path.join(root, "gina", ".password"), "\n", { mode: 0o600 });
        r = await verify("gina", "", root);
        assert(r.ok === false && r.reason === "bad-credentials", "emptySubmittedPasswordRefused " + JSON.stringify(r));
        r = await verify("alice", "", root);
        assert(r.ok === false && r.reason === "bad-credentials", "emptySubmittedPasswordRefusedWithHash " + JSON.stringify(r));
        r = await verify("gina", "anything", root);
        assert(r.ok === false && r.reason === "credential-unusable", "emptyPasswordFileUnusable " + JSON.stringify(r));
        assert((await exists(path.join(root, "gina", ".password"))) && !(await exists(path.join(root, "gina", ".hash"))), "emptyPasswordFileNotConsumed");

        // --- lexical username rejection: nothing outside the root is ever read ----------------------
        for (const bad of ["../outside/victim", "a/b", ".", "..", "/etc", "x\0y", ".hidden", "a".repeat(65), "a b"]) {
            r = await verify(bad, "victim", root);
            assert(r.ok === false && r.reason === "invalid-username", "rejects " + JSON.stringify(bad) + " " + JSON.stringify(r));
        }
        assert((await verify("a".repeat(64), "x", root)).reason === "unknown-user", "sixtyFourCharsIsValid");
        assert((await verify("La.King-1_2", "x", root)).reason === "unknown-user", "dotsDashesUnderscoresValid");

        // --- symlink escapes (audit 2026-09-14, auditor-1-003) --------------------------------------
        // user directory is a symlink to an outside directory holding a valid .hash and .password
        await fs.symlink(path.join(outside, "victim"), path.join(root, "linked"));
        r = await verify("linked", "victim", root);
        assert(r.ok === false && r.reason === "userdir-refused", "symlinkedUserDirRefused " + JSON.stringify(r));
        assert(await exists(path.join(outside, "victim", ".password")), "outsidePasswordNotConsumedThroughDirLink");

        // .hash is a symlink to an outside file with a valid digest
        await fs.mkdir(path.join(root, "carol"));
        await fs.symlink(path.join(outside, "sibling.hash"), path.join(root, "carol", ".hash"));
        r = await verify("carol", "sibling", root);
        assert(r.ok === false && r.reason === "credential-unusable", "symlinkedHashRefused " + JSON.stringify(r));

        // .password is a symlink to an outside file: refused, target untouched, no .hash created
        await fs.mkdir(path.join(root, "dan"));
        await fs.symlink(path.join(outside, "victim", ".password"), path.join(root, "dan", ".password"));
        r = await verify("dan", "victim", root);
        assert(r.ok === false && r.reason === "credential-unusable", "symlinkedPasswordRefused " + JSON.stringify(r));
        assert((await fs.readFile(path.join(outside, "victim", ".password"), "utf8")) === "victim\n", "outsidePasswordUnchanged");
        assert(!(await exists(path.join(root, "dan", ".hash"))), "noHashMaterialisedThroughFileLink");
        assert(await exists(path.join(root, "dan", ".password")), "linkItselfNotUnlinked");

        // .password present but .hash is a symlink: nothing is consumed or written
        await fs.mkdir(path.join(root, "erin"));
        await fs.writeFile(path.join(root, "erin", ".password"), "erin", { mode: 0o600 });
        await fs.symlink(path.join(outside, "sibling.hash"), path.join(root, "erin", ".hash"));
        r = await verify("erin", "erin", root);
        assert(r.ok === false && r.reason === "credential-unusable", "passwordNotConsumedOverSymlinkedHash " + JSON.stringify(r));
        assert(await exists(path.join(root, "erin", ".password")), "erinPasswordStillPresent");
        assert((await fs.readFile(path.join(outside, "sibling.hash"), "utf8")).trim() === sha512Hex("sibling"), "outsideHashUnchanged");

        // a user entry that is a regular file, not a directory
        await fs.writeFile(path.join(root, "flat"), "x");
        r = await verify("flat", "x", root);
        assert(r.ok === false && r.reason === "userdir-refused", "fileInsteadOfDirRefused");

        // --- root-level symlink is the documented migration shape: everything works through it -----
        const linkedRoot = path.join(base, "users-link");
        await fs.symlink(root, linkedRoot);
        r = await verify("alice", "s3cret", linkedRoot);
        assert(r.ok === true, "rootSymlinkRead");
        await fs.mkdir(path.join(root, "frank"));
        await fs.writeFile(path.join(root, "frank", ".password"), "frank", { mode: 0o600 });
        r = await verify("frank", "frank", linkedRoot);
        assert(r.ok === true && !(await exists(path.join(root, "frank", ".password"))) && (await exists(path.join(root, "frank", ".hash"))), "rootSymlinkMaterialiseAndUnlink");
        assert(ctx.lines.length === 0, "noNoticesOnTheHappyPaths: " + ctx.lines.join(" | "));
    } finally {
        await fs.rm(base, { recursive: true, force: true });
    }
}
