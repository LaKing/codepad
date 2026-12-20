// @DOC The actual CSRF hook accepts a state-changing request only with the exact cookie token in the header: a different, short or array header is 403 (isolated stub ß).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import csrf from "../hooks@servers/fastify.csrf-protection.mjs";
async function isolated() {
    let csrfCheck;
    const fastify = {
        get: () => {},
        post: () => {},
        addHook: (_name, fn) => {
            csrfCheck = fn;
        },
    };
    globalThis.ß = {
        LANGUAGES: { en: "English", hu: "Hungarian" },
        module: { session: {} },
        HOSTNAME: "fixture.invalid",
        context: { runAsSystem: (fn) => fn() },
        hooks: { onLogout: async () => {} },
        isFunction: (value) => typeof value === "function",
        translator: () => (value) => value,
    };
    const reply = {
        status: 200,
        code(value) {
            this.status = value;
            return this;
        },
        send(value) {
            return value;
        },
        redirect() {},
        setCookie() {},
    };
    await csrf.call({ config: { cookiePolicy: { sameSite: "none" } }, msg() {} }, { fastify });
    const token = "a".repeat(64);
    for (const header of [token, "b".repeat(64), "short", [token]]) {
        reply.status = 200;
        await csrfCheck({ method: "POST", cookies: { "bp-csrf": token }, headers: { "x-csrf-token": header } }, reply);
        assert.equal(reply.status, header === token ? 200 : 403);
    }
}
export default async function () {
    execFileSync(process.execPath, [fileURLToPath(import.meta.url), "--isolated"], { timeout: 5000, stdio: "pipe" });
}
if (process.argv.includes("--isolated")) await isolated();
