// @DOC Unprivileged client for a root-registered service: `status` is a read-only systemd query; the mutating verbs connect to the instance's root-owned control socket, send nothing, and accept exactly one result record.
import fs from "node:fs";
import net from "node:net";
import { spawnSync } from "node:child_process";
import { serviceIdentity, parseControlRecord, exitCodeFor, EXIT_CODES, RECORD_MAX_BYTES, VERBS } from "../core/service-control.mjs";

const [projectArgument = process.cwd(), verb = "restart"] = process.argv.slice(2);
if (![...VERBS, "status"].includes(verb)) throw new Error("Expected start, stop, restart, reset-failed or status");
const project = fs.realpathSync(projectArgument);
const registry = "/etc/boilerplate/projects/" + serviceIdentity(project) + ".json";
for (const entry of ["/etc", "/etc/boilerplate", "/etc/boilerplate/projects", registry]) {
    const stat = fs.lstatSync(entry);
    if (stat.isSymbolicLink() || stat.uid !== 0 || (stat.mode & 0o022)) throw new Error("Service registration must be root-owned and not group/world-writable: " + entry);
}
const registration = JSON.parse(fs.readFileSync(registry, "utf8"));
if (registration.project !== project || !/^[A-Za-z0-9][A-Za-z0-9_-]*\.service$/.test(registration.unit) || !/^[a-f0-9]{12}$/.test(registration.instance || "")) throw new Error("Invalid service registration");

if (verb === "status") {
    // Read-only and unprivileged: systemd started the service. Application
    // readiness is `bash @boilerplate/tooling/ready.sh`, a different question.
    const result = spawnSync("/usr/bin/systemctl", ["show", "-p", "LoadState,ActiveState,SubState,Result,NRestarts,Job", "--", registration.unit], { stdio: "inherit" });
    process.exit(result.status ?? 1);
}

const directory = verb === "reset-failed" ? registration.operatorDirectory : registration.runtimeDirectory;
const socketPath = directory + "/" + verb + ".sock";
// The connection IS the request. Nothing is written; the helper reads nothing.
const client = net.createConnection(socketPath);
let buffer = "";
let done = false;
const finish = (record, note) => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    if (record) process.stdout.write(Object.entries(record).map(([k, v]) => k + "=" + v).join(" ") + "\n");
    if (note) process.stderr.write(note + "\n");
    process.exit(exitCodeFor(record));
};
// Longer than the helper's own bound (75 s command + queries) and the service's
// TimeoutStartSec (120 s): the helper is expected to answer first.
const timer = setTimeout(() => { client.destroy(); finish(null, "service-control: no result record within 130 s — outcome unknown, do not retry blindly; check `status`"); }, 130000);
client.on("data", (chunk) => {
    buffer += String(chunk);
    if (Buffer.byteLength(buffer) > RECORD_MAX_BYTES) { client.destroy(); finish(null, "service-control: oversized response"); }
});
client.on("end", () => finish(parseControlRecord(buffer), parseControlRecord(buffer) ? null : "service-control: connection closed without a valid result record — outcome NOT confirmed"));
client.on("error", (error) => {
    const hint = error.code === "EACCES" ? " (is " + process.env.USER + " in " + (verb === "reset-failed" ? registration.operatorGroup : registration.runtimeGroup) + "? group changes need a new login)" : error.code === "ENOENT" ? " (is the control socket unit enabled?)" : "";
    finish(null, "service-control: cannot reach " + socketPath + ": " + error.message + hint);
});
process.exitCode = EXIT_CODES["no-record"];
