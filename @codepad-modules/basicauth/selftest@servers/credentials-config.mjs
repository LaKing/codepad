// @DOC Regression: the config/users.json credential source — sha512 and plaintext entries, wrong password, unknown user, config precedence over the userdir, the config definition and its validator, and the authenticate.credentials hook contract.
// Safe on a live thread: pure helpers plus a randomized mkdtemp users root for the precedence case; no
// registry, no network, no shared state.
/* global ß */
import fs from "node:fs/promises";
import path from "node:path";
import sha512Hex, * as helpers from "../fun/credentials.mjs";
import verifyCredentials from "../run@servers/verifyCredentials.mjs";
import usersDefinition, { validate, validEntry } from "../config/users.mjs";
import credentialsHook, { index as credentialsIndex } from "../hooks@servers/authenticate.credentials.mjs";

function assert(condition, message) {
    if (!condition) throw new Error("credentials-config: " + message);
}

function context(users) {
    const credentials = (...args) => sha512Hex(...args);
    Object.assign(credentials, helpers);
    const lines = [];
    return { fun: { credentials }, config: { users }, ntc: (...a) => lines.push(a.join(" ")), msg: () => {}, lines };
}

export default async function () {
    const users = { users: { alice: { sha512: sha512Hex("correct horse") }, bob: { password: "plain:with:colons" }, broken: { sha512: "nothex" } } };
    const ctx = context(users);
    const verify = (args) => verifyCredentials.call(ctx, { usersDir: "/nonexistent-users-root", ...args });

    let r = await verify({ username: "alice", password: "correct horse" });
    assert(r.ok === true && r.username === "alice" && r.source === "config", "sha512EntrySuccess " + JSON.stringify(r));
    r = await verify({ username: "bob", password: "plain:with:colons" });
    assert(r.ok === true && r.source === "config", "plaintextEntrySuccess");
    r = await verify({ username: "alice", password: "wrong" });
    assert(r.ok === false && r.reason === "bad-password", "wrongPassword " + JSON.stringify(r));
    r = await verify({ username: "ALICE", password: "correct horse" });
    assert(r.ok === false && r.reason !== "bad-password", "usernamesAreCaseSensitive " + JSON.stringify(r));
    r = await verify({ username: "carol", password: "correct horse" });
    assert(r.ok === false && r.username === "carol", "unknownUserFails " + JSON.stringify(r));
    r = await verify({ username: "broken", password: "anything" });
    assert(r.ok === false && r.reason === "credential-unusable", "malformedEntryUnusable " + JSON.stringify(r));
    r = await verify({ username: "constructor", password: "x" });
    assert(r.ok === false, "prototypeNamesAreNotEntries");
    r = await verify({ username: "", password: "x" });
    assert(r.ok === false && r.reason === "bad-credentials", "emptyUsernameRefused");
    r = await verify({ username: "alice", password: undefined });
    assert(r.ok === false && r.reason === "bad-credentials", "missingPasswordRefused");

    // --- precedence: a config entry is authoritative, the userdir is not consulted for that name -----
    await fs.mkdir(ß.RUNTIME.temporary, { recursive: true });
    const root = await fs.mkdtemp(path.join(ß.RUNTIME.temporary, "cp-cred-config-"));
    try {
        await fs.mkdir(path.join(root, "alice"));
        await fs.writeFile(path.join(root, "alice", ".hash"), sha512Hex("userdir secret") + "\n", { mode: 0o600 });
        await fs.mkdir(path.join(root, "dave"));
        await fs.writeFile(path.join(root, "dave", ".hash"), sha512Hex("dave secret") + "\n", { mode: 0o600 });
        r = await verifyCredentials.call(ctx, { username: "alice", password: "userdir secret", usersDir: root });
        assert(r.ok === false && r.reason === "bad-password", "userdirPasswordRefusedWhenConfigDefinesUser " + JSON.stringify(r));
        r = await verifyCredentials.call(ctx, { username: "alice", password: "correct horse", usersDir: root });
        assert(r.ok === true && r.source === "config", "configPasswordAdmitsWhenBothExist");
        r = await verifyCredentials.call(ctx, { username: "dave", password: "dave secret", usersDir: root });
        assert(r.ok === true && r.source === "userdir", "userdirStillDecidesForNamesNotInConfig");
        // config source unavailable (validation failed at boot) → userdir only
        r = await verifyCredentials.call(context(undefined), { username: "dave", password: "dave secret", usersDir: root });
        assert(r.ok === true && r.source === "userdir", "userdirWorksWithoutConfig");
    } finally {
        await fs.rm(root, { recursive: true, force: true });
    }

    // --- the definition's validator ---------------------------------------------------------------
    assert(validate({ users: {} }) === true, "skeletonValidates");
    assert(validate({}) === true, "emptyObjectValidates");
    assert(validate({ users: { a: { sha512: sha512Hex("x") } } }) === true, "digestEntryValidates");
    assert(validate({ users: { a: { password: "x" } } }) === true, "plaintextEntryValidates");
    assert(validate({ users: { a: { sha512: sha512Hex("x"), password: "x" } } }) === false, "rejectsBothKeys");
    assert(validate({ users: { a: {} } }) === false, "rejectsNeitherKey");
    assert(validate({ users: { a: { sha512: "abc" } } }) === false, "rejectsMalformedDigest");
    assert(validate({ users: { a: { password: "" } } }) === false, "rejectsEmptyPassword");
    assert(validate({ users: { a: "plain" } }) === false, "rejectsNonObjectEntry");
    assert(validate({ users: [] }) === false, "rejectsArrayUsers");
    assert(validate(null) === false && validate("x") === false, "rejectsNonObjectRoot");
    assert(validEntry({ sha512: sha512Hex("x").toUpperCase() }) === true, "acceptsUpperCaseHex");

    // --- the definition the config loader consumes: file name, skeleton, validator ------------------
    const definition = usersDefinition();
    assert(definition.file === "users.json" && definition.validate === validate, "definitionShape " + JSON.stringify(definition));
    assert(JSON.stringify(definition.defaults) === '{"users":{}}' && validate(definition.defaults) === true, "skeletonIsEmptyUsersAndValidates");

    // --- through the hook (index 20): the claimed username with its source on success, an advisory
    // reason on failure, silence on the IP path where no credential is submitted ----------------------
    assert(credentialsIndex === 20, "hookIndexPinned " + credentialsIndex);
    const hookCtx = { run: { verifyCredentials: (args) => verifyCredentials.call(ctx, { usersDir: "/nonexistent-users-root", ...args }) } };
    assert(JSON.stringify(await credentialsHook.call(hookCtx, { username: "alice", password: "correct horse", req: {} })) === JSON.stringify({ username: "alice", source: "config" }), "hookAdmitsConfigUser");
    assert(JSON.stringify(await credentialsHook.call(hookCtx, { username: "alice", password: "wrong", req: {} })) === JSON.stringify({ reason: "bad-password" }), "hookAdvisesReasonOnly");
    assert(JSON.stringify(await credentialsHook.call(hookCtx, { username: "carol", password: "x", req: {} })) === JSON.stringify({ reason: "users-root-missing" }), "hookUnknownUserReason");
    assert(JSON.stringify(await credentialsHook.call(hookCtx, { req: {} })) === "{}", "hookSilentOnIpPath");
    assert(JSON.stringify(await credentialsHook.call(hookCtx, { username: "alice", password: "", req: {} })) === JSON.stringify({ reason: "bad-credentials" }), "hookEmptyPasswordRefused");
}
