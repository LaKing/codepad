// @DOC Offline rendering of the service unit, control socket/service units, tmpfiles configuration and registration for the administrator installer and regression fixtures.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { serviceControl, readServiceSettings } from "../core/service-control.mjs";
const [project, unit, user, node, mode, output, helperSource] = process.argv.slice(2);
const helperVersion = createHash("sha256").update(fs.readFileSync(helperSource)).digest("hex").slice(0, 16);
// Resource limits: the instance's config/service-control.json, else derived from this host.
const result = serviceControl({ project, unit, user, node, mode, helperVersion, settings: readServiceSettings(project) });
const files = { unit: result.service, tmpfiles: result.tmpfiles, metadata: JSON.stringify(result.metadata) + "\n", identity: result.identity + "\n", "helper-version": helperVersion + "\n" };
for (const rendered of Object.values(result.sockets)) {
    files[rendered.socketUnit] = rendered.socket;
    files[rendered.serviceUnit] = rendered.service;
}
for (const [name, data] of Object.entries(files)) fs.writeFileSync(path.join(output, name), data, { flag: "wx", mode: 0o600 });
fs.writeFileSync(path.join(output, "manifest"), Object.keys(files).join("\n") + "\n", { flag: "wx", mode: 0o600 });
