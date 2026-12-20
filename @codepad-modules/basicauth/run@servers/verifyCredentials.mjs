// @DOC Verifies a username/password against config/users.json first, then the userdir (<USERS_DIR>/<user>/.hash, SHA-512 hex; a .password file is consumed into .hash); returns { ok, username, source, reason }
//
// Precedence: a username defined in config/users.json is authoritative and the userdir is not consulted
// for it — one definition per name, so removing a config entry can never leave a stale second credential
// alive. Expected failures are RETURNED (`ok: false` with a reason for the login log), never thrown.
// An empty submitted password is `bad-credentials` before any source is consulted, and an empty .password
// file is `credential-unusable` and left in place: a provisioning mistake must not open an account.
//
// Userdir containment (audit 2026-09-14, auditor-1-003): the users root is canonicalised once with
// realpath (a root-level symlink is the documented migration shape), the username is checked lexically
// before any filesystem access, the user directory must be a real directory (lstat: not a symlink), and
// .hash / .password are opened with O_NOFOLLOW so a symlinked credential file is refused by the kernel
// rather than by a string comparison. The .hash write is an exclusive-create temp file renamed into the
// verified directory; .password is unlinked only after it was read without following links and the
// rename succeeded. The window between lstat and the write needs write access to the users root, which
// already equals owning every credential in it.
import fs from "node:fs/promises";
import { constants as FS } from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";

const MAX_CREDENTIAL_BYTES = 4096;
const materializationWarned = new Set();

function failure(reason, username = null) {
    return { ok: false, username, source: null, reason };
}

// Read a small regular file without following a symlink at the final component (ELOOP → refused).
// O_NONBLOCK keeps a stray FIFO from blocking the request; the fstat then rejects anything not a file.
async function readCredentialFile(file) {
    let handle;
    try {
        handle = await fs.open(file, FS.O_RDONLY | FS.O_NOFOLLOW | FS.O_NONBLOCK);
    } catch (error) {
        if (error.code === "ENOENT") return { missing: true };
        return { refused: error.code || "open-failed" };
    }
    try {
        const stat = await handle.stat();
        if (!stat.isFile()) return { refused: "not-a-file" };
        if (stat.size > MAX_CREDENTIAL_BYTES) return { refused: "too-large" };
        return { content: await handle.readFile("utf8") };
    } catch (error) {
        return { refused: error.code || "read-failed" };
    } finally {
        await handle.close();
    }
}

// Publish a digest as <userDir>/.hash: exclusive-create temp file (0600) + fsync + rename.
async function writeHash(userDir, digest) {
    const temp = path.join(userDir, ".hash." + randomBytes(6).toString("hex") + ".tmp");
    let handle;
    try {
        handle = await fs.open(temp, FS.O_WRONLY | FS.O_CREAT | FS.O_EXCL, 0o600);
        await handle.writeFile(digest + "\n", "utf8");
        await handle.sync();
        await handle.close();
        handle = undefined;
        await fs.rename(temp, path.join(userDir, ".hash"));
    } finally {
        if (handle) await handle.close();
        await fs.rm(temp, { force: true });
    }
}

// The .password file is the operator's newest intent: derive its digest, materialise .hash, remove it.
// Returns the digest to verify against, or a refusal.
async function consumePasswordFile(context, userDir, hashPath, passwordPath, content) {
    const plaintext = content.replace(/[\r\n]+$/, "");
    if (plaintext === "") return { refused: "empty" };
    const digest = context.fun.credentials(plaintext);
    if (typeof digest !== "string") return { refused: "digest-failed" };
    try {
        await writeHash(userDir, digest);
        await fs.unlink(passwordPath);
    } catch (error) {
        // Verify anyway so an operator is not locked out of the tool they fix things with; say so once.
        if (!materializationWarned.has(userDir)) {
            materializationWarned.add(userDir);
            context.ntc("could not materialise " + hashPath + " from .password (" + (error.code || error.message) + "); the .password file stays in place until the directory is writable");
        }
    }
    return { digest };
}

async function verifyUserdir(context, username, password, usersDir) {
    if (!context.fun.credentials.validUsername(username)) return failure("invalid-username", username);
    if (typeof usersDir !== "string" || usersDir === "") return failure("users-root-missing", username);

    let root;
    try {
        root = await fs.realpath(usersDir);
    } catch {
        return failure("users-root-missing", username);
    }

    const userDir = path.join(root, username);
    let stat;
    try {
        stat = await fs.lstat(userDir);
    } catch (error) {
        return failure(error.code === "ENOENT" ? "unknown-user" : "userdir-refused", username);
    }
    if (stat.isSymbolicLink() || !stat.isDirectory()) return failure("userdir-refused", username);

    const hashPath = path.join(userDir, ".hash");
    const passwordPath = path.join(userDir, ".password");

    // A symlinked .hash is refused before anything is read or written into this directory.
    try {
        const hashStat = await fs.lstat(hashPath);
        if (hashStat.isSymbolicLink() || !hashStat.isFile()) return failure("credential-unusable", username);
    } catch (error) {
        if (error.code !== "ENOENT") return failure("credential-unusable", username);
    }

    let expected;
    const provisioning = await readCredentialFile(passwordPath);
    if (provisioning.refused) return failure("credential-unusable", username);
    if (!provisioning.missing) {
        const consumed = await consumePasswordFile(context, userDir, hashPath, passwordPath, provisioning.content);
        if (consumed.refused) return failure("credential-unusable", username);
        expected = consumed.digest;
    } else {
        const stored = await readCredentialFile(hashPath);
        if (stored.missing) return failure("no-credential", username);
        if (stored.refused) return failure("credential-unusable", username);
        expected = stored.content.trim();
        if (!context.fun.credentials.isSha512Hex(expected)) return failure("credential-unusable", username);
    }

    const submitted = context.fun.credentials(password);
    if (context.fun.credentials.digestsEqual(submitted, expected) === true) return { ok: true, username, source: "userdir", reason: null };
    return failure("bad-password", username);
}

function verifyConfigEntry(context, username, password, entry) {
    const submitted = context.fun.credentials(password);
    if (entry !== null && typeof entry === "object" && !Array.isArray(entry)) {
        const hasDigest = Object.prototype.hasOwnProperty.call(entry, "sha512");
        const hasPassword = Object.prototype.hasOwnProperty.call(entry, "password");
        if (hasDigest && !hasPassword && context.fun.credentials.isSha512Hex(entry.sha512)) {
            if (context.fun.credentials.digestsEqual(submitted, entry.sha512) === true) return { ok: true, username, source: "config", reason: null };
            return failure("bad-password", username);
        }
        if (hasPassword && !hasDigest && typeof entry.password === "string" && entry.password.length > 0) {
            // Plaintext entries are compared as digests too, so the comparison stays constant-time.
            if (context.fun.credentials.digestsEqual(submitted, context.fun.credentials(entry.password)) === true) return { ok: true, username, source: "config", reason: null };
            return failure("bad-password", username);
        }
    }
    return failure("credential-unusable", username);
}

export default async function verifyCredentials({ username, password, usersDir = ß.USERS_DIR, users = this.config?.users } = {}) {
    if (typeof username !== "string" || username === "" || typeof password !== "string" || password === "") return failure("bad-credentials", typeof username === "string" ? username : null);

    const entries = users && typeof users === "object" && !Array.isArray(users) ? users.users : undefined;
    if (entries && typeof entries === "object" && !Array.isArray(entries) && Object.prototype.hasOwnProperty.call(entries, username)) {
        return verifyConfigEntry(this, username, password, entries[username]);
    }
    return await verifyUserdir(this, username, password, usersDir);
}
