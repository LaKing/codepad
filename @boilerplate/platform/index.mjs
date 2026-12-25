// @DOC Host capabilities used by core and standalone tools. Select from Node's host, never from project configuration.
import * as linux from "./linux.mjs";
import * as darwin from "./darwin.mjs";

export function platformFor(name) {
    if (name === "linux") return linux;
    if (name === "darwin") return darwin;
    throw new Error("Unsupported boilerplate host " + name);
}

export const host = platformFor(process.platform);

// Existing offline fixtures inject a Linux stat reader independently of the test host.
export function processIdentity(pid, options) {
    if (!Number.isInteger(pid) || pid <= 0) return { state: "unknown", reason: "invalid pid" };
    return options?.read ? linux.processIdentity(pid, options) : host.processIdentity(pid);
}
