// @DOC `mcp-token.mjs rebind`, offline through the CLI on a scratch secrets directory: the compare-and-swap moves a binding from the expected id and preserves the token; a mismatched `from`, an unbound token, a missing or invalid file refuse without writing; already-bound writes nothing; exit codes 0, 1, 64; `bind` still refuses a change; rotation keeps the rebind note.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const TOOL = path.resolve("@boilerplate/tooling/mcp-token.mjs");
const TOKEN = "a".repeat(64);
const FROM = "from-principal";
const TO = "to-principal";
const OTHER = "other-principal";
const BOUND = { token: TOKEN, created: "2026-01-01T00:00:00.000Z", user_id: FROM, bound: "2026-01-02T00:00:00.000Z" };

// publishToken replaces the file through a rename, so an unchanged inode together with
// unchanged bytes shows that nothing was published, not only that the content matches.
async function snapshot(file) {
    const { ino, mtimeMs } = await stat(file);
    return { ino, mtimeMs, content: await readFile(file, "utf8") };
}

export default async function () {
    await mkdir("runtime/temporary", { recursive: true });
    const base = await mkdtemp(path.resolve("runtime/temporary/mcp-token-rebind-"));
    try {
        const secrets = path.join(base, "secrets");
        const file = path.join(secrets, "mcp-local-token.json");
        await mkdir(path.join(base, "@boilerplate"), { recursive: true });
        await writeFile(path.join(base, "@boilerplate", "version"), "0\n");
        await mkdir(secrets, { recursive: true, mode: 0o700 });

        // Every call names the scratch directory in its own environment: an operator's
        // SECRETS_DIR in the worker's environment must never reach a live token.
        const env = { ...process.env, SECRETS_DIR: secrets };
        const tool = (mode, ...args) =>
            run(process.execPath, [TOOL, mode, base, ...args], { env }).then(
                ({ stdout, stderr }) => ({ code: 0, output: stdout + stderr }),
                (error) => ({ code: error.code, output: String(error.stdout) + String(error.stderr) }),
            );
        const seed = async (content) => {
            await rm(file, { force: true });
            await writeFile(file, typeof content === "string" ? content : JSON.stringify(content), { mode: 0o600 });
        };
        const refuses = async (args, pattern, message) => {
            const before = await snapshot(file);
            const result = await tool("rebind", ...args);
            assert.equal(result.code, 1, message + ": " + result.output);
            assert.match(result.output, pattern, message);
            assert.deepEqual(await snapshot(file), before, message + " must not write");
        };

        // A missing file refuses and creates nothing.
        const missing = await tool("rebind", FROM, TO);
        assert.equal(missing.code, 1, missing.output);
        assert.match(missing.output, /no valid token file/);
        assert.equal(await stat(file).catch(() => null), null, "a refused rebind must not create the token file");

        // Invalid files and an unbound token refuse.
        await seed("not json");
        await refuses([FROM, TO], /no valid token file/, "unparsable file");
        await seed({ token: "short", user_id: FROM });
        await refuses([FROM, TO], /no valid token file/, "invalid token value");
        await seed({ token: TOKEN, created: BOUND.created });
        await refuses([FROM, TO], /not bound/, "unbound token");

        // A mismatched `from` refuses and names the actual binding.
        await seed({ ...BOUND, user_id: OTHER });
        await refuses([FROM, TO], new RegExp("bound to " + OTHER), "mismatched from");

        // A missing or empty id is a usage error, also when the binding would match.
        await seed(BOUND);
        const before = await snapshot(file);
        for (const args of [[], [FROM], ["", TO], [FROM, " "]]) {
            const usage = await tool("rebind", ...args);
            assert.equal(usage.code, 64, JSON.stringify(args) + ": " + usage.output);
            assert.match(usage.output, /Usage: .*rebind <project-root> <from_user_id> <to_user_id>/);
        }
        assert.deepEqual(await snapshot(file), before, "a usage error must not write");

        // The swap: only the binding moves, the token and the older fields stay.
        const started = Date.now();
        const swapped = await tool("rebind", FROM, TO);
        assert.equal(swapped.code, 0, swapped.output);
        assert.match(swapped.output, /rebound from from-principal to principal to-principal/);
        assert.equal(swapped.output.includes(TOKEN), false, "no credential printed");
        const record = JSON.parse(await readFile(file, "utf8"));
        const { rebound, ...kept } = record;
        assert.deepEqual(kept, { ...BOUND, user_id: TO, rebound_from: FROM });
        assert.ok(Date.parse(rebound) >= started - 1000 && Date.parse(rebound) <= Date.now() + 1000, "the rebind time is noted: " + rebound);
        assert.equal((await stat(file)).mode & 0o777, 0o600);

        // A rerun answers already-bound without writing; the older note stays.
        const settled = await snapshot(file);
        const again = await tool("rebind", FROM, TO);
        assert.equal(again.code, 0, again.output);
        assert.match(again.output, /already-bound/);
        assert.deepEqual(await snapshot(file), settled, "already-bound must not write");

        // `bind` still refuses any change of an existing binding, the rebound one included.
        const bind = await tool("bind", OTHER);
        assert.equal(bind.code, 1, bind.output);
        assert.match(bind.output, /already bound to to-principal; rebinding is not automatic/);
        assert.deepEqual(await snapshot(file), settled, "a refused bind must not write");

        // Rotation changes only the secret, so the rebind note survives it.
        const rotated = await tool("rotate");
        assert.equal(rotated.code, 0, rotated.output);
        const afterRotation = JSON.parse(await readFile(file, "utf8"));
        assert.notEqual(afterRotation.token, TOKEN);
        assert.deepEqual(
            { user_id: afterRotation.user_id, bound: afterRotation.bound, rebound_from: afterRotation.rebound_from, rebound: afterRotation.rebound },
            { user_id: TO, bound: BOUND.bound, rebound_from: FROM, rebound },
        );
    } finally {
        await rm(base, { recursive: true, force: true });
    }
}

// Phase 1 of the tester's run (include/suiteLanes.mjs): beside every thread's isolated tests.
export const isolated = "every tool call runs as a child with SECRETS_DIR set to its own mkdtemp root; no instance secret or process-wide state";
