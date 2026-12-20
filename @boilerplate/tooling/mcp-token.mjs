// @DOC Provision or rotate the local MCP application-administrator token in the framework's secrets directory (ß.SECRETS contract: SECRETS_DIR or <project>/secrets). `provision` creates one only when absent or invalid and preserves a valid one; `rotate` replaces it; `rebind` moves an existing binding by compare-and-swap, offline, with no database check. All run the read/check/publish sequence under the shared kernel lease the config loader uses, re-reading under the lock, so concurrent provisioners publish exactly one token. Prints no credential.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { secretsDirectory } from "../core/secrets-directory.mjs";
import { withConfigLock } from "../core/config-lock.mjs";
// The token file format and its writes belong to the module that declares the token (config@mcp/localToken.mjs).
import { readValidToken, publishToken, bindTokenFile, rebindTokenFile } from "../../@system-modules/mcp-server/include/localTokenFile.mjs";

export const FILE_NAME = "mcp-local-token.json";
const USAGE = "Usage: mcp-token.mjs provision|rotate|check [project-root] | bind <project-root> <user_id> | rebind <project-root> <from_user_id> <to_user_id>";
const isId = (value) => typeof value === "string" && value.trim() !== "";

// The same resolution the running application performs: ß.SECRETS is
// `SECRETS_DIR` or `./secrets`, relative to the project root it runs from.
export function tokenFile(project) {
    const previous = process.cwd();
    process.chdir(project);
    try { return path.join(secretsDirectory(), FILE_NAME); } finally { process.chdir(previous); }
}

// mode: "check" | "provision" | "rotate" | "bind" | "rebind". Returns { outcome, file }; outcomes:
// "missing" | "present-bound" | "present-unbound" (check), "preserved" | "provisioned" (provision), "rotated",
// "bound" | "already-bound" | "refused" (bind), "rebound" | "already-bound" | "refused" (rebind).
// rebind takes `argument` as the expected binding and `target` as the new one.
export async function manageToken(mode, project, argument, target) {
    if (!["provision", "rotate", "check", "bind", "rebind"].includes(mode)) throw new Error(USAGE);
    if (mode === "rebind" && !(isId(argument) && isId(target))) throw new Error(USAGE);
    const root = fs.realpathSync(project);
    if (!fs.statSync(path.join(root, "@boilerplate/version")).isFile()) throw new Error("Not a Boilerplate project: " + root);
    const file = tokenFile(root);
    const directory = path.dirname(file);
    if (mode === "check") { const value = readValidToken(file); return { outcome: value ? (value.user_id ? "present-bound" : "present-unbound") : "missing", file, user_id: value?.user_id || null }; }
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    if (fs.lstatSync(directory).isSymbolicLink()) throw new Error("Refusing: " + directory + " is a symlink");
    // Serialize read/check/publish under the loader's lease for this directory
    // and decide on a re-read taken while the lease is held.
    return await withConfigLock(directory, async () => {
        const current = readValidToken(file);
        if (mode === "bind") return { ...bindTokenFile(file, argument), file };
        if (mode === "rebind") return { ...rebindTokenFile(file, argument, target), file };
        if (mode === "provision" && current) return { outcome: "preserved", file };
        // Rotation keeps the principal binding and its provenance; only the secret changes.
        publishToken(file, current?.user_id ? { user_id: current.user_id, bound: current.bound, rebound_from: current.rebound_from, rebound: current.rebound } : {});
        return { outcome: mode === "provision" ? "provisioned" : "rotated", file };
    });
}

// Entry-point detection must compare CANONICAL paths: in an application checkout
// argv[1] is the checkout's @boilerplate symlink path while import.meta.url is
// already resolved into the framework checkout.
function invokedDirectly() {
    if (!process.argv[1]) return false;
    try { return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); } catch { return false; }
}

if (invokedDirectly()) {
    const [mode = "provision", projectArgument = process.cwd(), argument, target] = process.argv.slice(2);
    try {
        const { outcome, file, reason, user_id, rebound_from } = await manageToken(mode, projectArgument, argument, target);
        const messages = {
            "present-bound": "mcp-local-token: provisioned and bound to principal " + user_id + " (" + file + ")",
            "present-unbound": "mcp-local-token: provisioned but NOT bound to a principal — the transport refuses until `cli.sh @mcp mcp-principal create` runs (" + file + ")",
            bound: "mcp-local-token: bound to principal " + user_id + " — restart the mcp thread",
            rebound: "mcp-local-token: rebound from " + rebound_from + " to principal " + user_id + " — restart the mcp thread",
            "already-bound": "mcp-local-token: already-bound to " + user_id,
            refused: "mcp-local-token: refused — " + reason,
            missing: "mcp-local-token: NOT provisioned or invalid (" + file + ")",
            preserved: "mcp-local-token: valid token preserved (" + file + ")",
            provisioned: "mcp-local-token: provisioned " + file + " — restart the mcp thread if it is running",
            rotated: "mcp-local-token: rotated " + file + " — now restart the mcp thread (existing MCP sessions end); generated client configuration is refreshed by its provisioning bootstep:\n  bash @boilerplate/tooling/cli.sh @worker restart mcp",
        };
        console.log(messages[outcome]);
        process.exit(["missing", "present-unbound", "refused"].includes(outcome) ? 1 : 0);
    } catch (error) {
        console.error("mcp-token: " + error.message);
        process.exit(error.message.startsWith("Usage") ? 64 : 1);
    }
}
