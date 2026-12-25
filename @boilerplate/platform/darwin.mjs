// @DOC Darwin process identity and Unix socket capacity. A missing helper must never authorize takeover.
export { descriptors } from "./darwin-files.mjs";
import fs from "node:fs";
import os from "node:os";
import { createHash } from "node:crypto";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// XNU bsd/sys/un.h defines sun_path[104]. Reserve a byte for the terminating NUL.
export const socketBytes = 103;
export const defaultListenerHost = "127.0.0.1";
// The long per-user TMPDIR can exceed sun_path. The /tmp alias is a symlink and fails the fixture owner check.
export const shortFixtureBase = "/private/tmp";

export function decodeIdentity({ status, error, stdout }) {
    if (error) return { state: "unknown", reason: error.code || "probe failed" };
    if (status === 3) return { state: "dead" };
    if (status === 0 && /^[1-9][0-9]*\n$/.test(stdout) && Number.isSafeInteger(Number(stdout))) return { state: "alive", starttime: Number(stdout) };
    return { state: "unknown", reason: "Darwin process identity unavailable" };
}

export function processIdentity(pid) {
    // Resolve the framework even under --preserve-symlinks.
    const helper = path.resolve(fs.realpathSync(fileURLToPath(new URL(".", import.meta.url))), "../../runtime/platform/darwin-identity");
    return decodeIdentity(spawnSync(helper, [String(pid)], { encoding: "utf8", timeout: 1500 }));
}

// Native development must not inherit the public proxy bind address.
export function configureDevelopment(config, env) {
    // Authoring profiles must live outside the source tree. Separate two checkouts of the same application.
    const instance = createHash("sha256").update(process.cwd()).digest("hex").slice(0, 16);
    config.AUTHORING_WORKDIR ||= path.join(os.homedir(), "Library/Application Support/Boilerplate", instance, "claude-code");
    config.HOSTNAME ||= "bp.localhost";
    config.SERVER_HOST = env.SERVER_HOST = defaultListenerHost;
    if (!config.SERVER_PORT && !env.SERVER_PORT) env.SERVER_PORT = "8443";
}
