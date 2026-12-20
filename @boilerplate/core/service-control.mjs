// @DOC Render a fixed unprivileged service plus its root-owned control sockets (one verb per socket, no privileged request parsing); parse the helper's single-line result record.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { assertSocketPath } from "./unix-sockets.mjs";
import { NO_RESTART_EXIT_CODES } from "./exit-codes.mjs";
import { stopTimeoutS } from "./shutdown.mjs";

export const VERBS = ["start", "stop", "restart", "reset-failed"];
export const RUNTIME_VERBS = ["start", "stop", "restart"];
export const CONTROL_ROOT = "/run/boilerplate-control";
export const HELPER_DIRECTORY = "/usr/libexec/boilerplate-control";
// Helpers are content-addressed (`verb-<sha256[0:16]>`): an instance's units
// name the helper version they were rendered with.
export function helperPath(helperVersion) {
    if (!/^[a-f0-9]{16}$/.test(helperVersion || "")) throw new Error("Expected a 16-hex helper version");
    return HELPER_DIRECTORY + "/verb-" + helperVersion;
}

// Result records: exactly one line, `key=value` pairs separated by single
// spaces, keys and values from these sets. Anything else is not a record.
export const RECORD_MAX_BYTES = 512;
export const RESULTS = ["ok", "busy", "refused", "failed", "timeout"];
export const RECORD_KEYS = ["result", "verb", "unit", "reason", "code", "job", "active", "sub", "nrestarts", "unit_result", "holder"];
export const EXIT_CODES = { ok: 0, failed: 1, timeout: 70, busy: 75, refused: 77, "no-record": 69 };

export function serviceIdentity(project) {
    if (typeof project !== "string" || !/^\/[A-Za-z0-9_./@-]+$/.test(project) || path.normalize(project) !== project || project === "/")
        throw new Error("Expected a normalized absolute project path without whitespace or systemd specifiers");
    return createHash("sha256").update(project).digest("hex");
}

function assertUnit(unit) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]*\.service$/.test(unit)) throw new Error("Expected a simple service unit name");
}

export function controlNames(project) {
    const identity = serviceIdentity(project);
    const instance = identity.slice(0, 12);
    return {
        identity,
        instance,
        runtimeGroup: "bpctl-" + instance,
        operatorGroup: "bpctl-" + instance + "-ops",
        runtimeDirectory: CONTROL_ROOT + "/" + instance,
        operatorDirectory: CONTROL_ROOT + "/" + instance + "-ops",
        lock: CONTROL_ROOT + "/" + instance + ".lock",
        socket: (verb) =>
            assertSocketPath((verb === "reset-failed" ? CONTROL_ROOT + "/" + instance + "-ops/" : CONTROL_ROOT + "/" + instance + "/") + verb + ".sock", {
                consumer: "service-control",
            }),
        unitBase: (verb) => "boilerplate-control-" + instance + "-" + verb,
    };
}

// Resource limits of the application unit, from the instance's
// config/service-control.json. The installer renders as root from a
// runtime-owned file, so every value is pinned to a strict pattern: nothing
// else can reach the unit text.
export const LIMITS_FILE = "config/service-control.json";
const GIB = 1024 ** 3;
// cpuQuota: up to six digits stays inside what systemd parses; above the
// host's CPUs it only means no throttling.
const LIMIT_PATTERNS = { cpuQuota: /^[1-9][0-9]{0,5}%$/, memoryHigh: /^[1-9][0-9]{0,19}[KMGT]?$/, memoryMax: /^[1-9][0-9]{0,19}[KMGT]?$/ };
// systemd parses sizes into a uint64 (ERANGE beyond it) and reads UINT64_MAX
// as "infinity", so a memory limit must expand below that. BigInt: a Number
// loses the exact byte count long before.
const MEMORY_LIMIT_BYTES = 2n ** 64n - 1n;

function memoryBytes(value) {
    const unit = value.match(/[KMGT]$/)?.[0];
    return BigInt(unit ? value.slice(0, -1) : value) * 1024n ** BigInt(unit ? "KMGT".indexOf(unit) + 1 : 0);
}

// The kernel's view, not a container's: nspawn and cgroup limits of an
// enclosing container do not show here. An explicit setting pins such hosts.
export function hostSize() {
    return { cpus: os.availableParallelism(), memory: os.totalmem() };
}

// Unset values are a share of the host: half its CPUs, a quarter of its memory
// as MemoryHigh (reclaim pressure) and half as MemoryMax (OOM kill), so the
// rest stays for the host and sibling containers. The floors are the fixed
// limits every unit had before (600%, 4G, 8G): re-provisioning never tightens
// an instance. MemoryHigh at or above MemoryMax would never act, so it is refused.
export function serviceLimits(settings = {}, host = hostSize()) {
    if (settings === null || typeof settings !== "object" || Array.isArray(settings)) throw new Error(LIMITS_FILE + ": expected a JSON object");
    for (const key of Object.keys(settings))
        if (!Object.hasOwn(LIMIT_PATTERNS, key))
            throw new Error(LIMITS_FILE + ": unknown setting " + JSON.stringify(key) + " (known: " + Object.keys(LIMIT_PATTERNS).join(", ") + ")");
    const derived = {
        cpuQuota: Math.max(600, Math.floor(host.cpus / 2) * 100) + "%",
        memoryHigh: Math.max(4, Math.floor(host.memory / GIB / 4)) + "G",
        memoryMax: Math.max(8, Math.floor(host.memory / GIB / 2)) + "G",
    };
    const limits = { ...derived, ...settings };
    for (const [key, pattern] of Object.entries(LIMIT_PATTERNS)) {
        if (typeof limits[key] !== "string" || !pattern.test(limits[key]))
            throw new Error(LIMITS_FILE + ": invalid " + key + " " + JSON.stringify(limits[key]) + " (expected a string like " + JSON.stringify(derived[key]) + ")");
    }
    for (const key of ["memoryHigh", "memoryMax"]) {
        if (memoryBytes(limits[key]) >= MEMORY_LIMIT_BYTES)
            throw new Error(LIMITS_FILE + ": invalid " + key + " " + JSON.stringify(limits[key]) + " (beyond systemd's byte range)");
    }
    if (memoryBytes(limits.memoryHigh) >= memoryBytes(limits.memoryMax))
        throw new Error(LIMITS_FILE + ": memoryHigh " + limits.memoryHigh + " must be below memoryMax " + limits.memoryMax);
    return limits;
}

// Absent file: derived limits. A symlink is refused because root reads it.
export function readServiceSettings(project) {
    const file = path.join(project, LIMITS_FILE);
    let stat;
    try {
        stat = fs.lstatSync(file);
    } catch (error) {
        if (error.code === "ENOENT") return {};
        throw error;
    }
    if (!stat.isFile()) throw new Error(LIMITS_FILE + ": expected a regular file, not a link or directory");
    try {
        return JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
        throw new Error(LIMITS_FILE + ": not valid JSON");
    }
}

export function serviceControl({
    project,
    unit,
    user = "codepad",
    node = "/usr/bin/node",
    mode = "development",
    helperVersion = "0000000000000000",
    settings = {},
    host = hostSize(),
}) {
    const names = controlNames(project);
    const helper = helperPath(helperVersion);
    const limits = serviceLimits(settings, host);
    assertUnit(unit);
    if (!/^[a-z_][a-z0-9_-]*$/.test(user) || user === "root") throw new Error("Expected a non-root service user");
    serviceIdentity(node);
    if (!["development", "production"].includes(mode)) throw new Error("Expected development or production mode");
    const metadata = {
        project,
        unit,
        user,
        instance: names.instance,
        runtimeGroup: names.runtimeGroup,
        operatorGroup: names.operatorGroup,
        runtimeDirectory: names.runtimeDirectory,
        operatorDirectory: names.operatorDirectory,
        helper,
        verbs: VERBS,
    };
    // KillMode=mixed, never control-group: the shutdown is designed for ONE sender. The
    // launcher TERMs each master once (core/shutdown-runtime.sh), the master drains its
    // threads, MongoDB stops only after every Node process is confirmed gone, and the log
    // pipe stays open until the launcher's last line (starter.sh). control-group made
    // systemd TERM every process at once: threads got a second signal mid-drain ("SIGTERM
    // during draining"), mongod stopped under live writes, tee died and every later log
    // write hit EPIPE. TimeoutStopSec covers the launcher's worst case (stopTimeoutS).
    // SuccessExitStatus=143: the launcher's TERM trap exits 143 (starter.sh), and systemd
    // counts only exit 0 or death BY a signal as clean, so every ordinary stop left the unit failed.
    const service = `[Unit]
Description=Boilerplate ${project}
After=network.target
StartLimitIntervalSec=300
StartLimitBurst=5

[Service]
Type=simple
WorkingDirectory=${project}
User=${user}
Group=${user}
Environment=NODE_BIN=${node}
Environment=NODE_ENV=${mode}
ExecStart=/bin/bash ${project}/@boilerplate/starter.sh
NoNewPrivileges=yes
CapabilityBoundingSet=CAP_NET_BIND_SERVICE
AmbientCapabilities=CAP_NET_BIND_SERVICE
Restart=always
RestartPreventExitStatus=${NO_RESTART_EXIT_CODES.join(" ")}
RestartSec=10
SuccessExitStatus=143
TimeoutStopSec=${stopTimeoutS()}
KillMode=mixed
MemoryMax=${limits.memoryMax}
MemoryHigh=${limits.memoryHigh}
CPUQuota=${limits.cpuQuota}
LimitNOFILE=infinity
LimitCORE=infinity
StandardInput=null

[Install]
WantedBy=multi-user.target
`;
    const sockets = {};
    for (const verb of VERBS) {
        const group = verb === "reset-failed" ? names.operatorGroup : names.runtimeGroup;
        const base = names.unitBase(verb);
        sockets[verb] = {
            socketUnit: base + ".socket",
            serviceUnit: base + "@.service",
            socket: `[Unit]
Description=Boilerplate control: ${verb} ${unit} (${project})
CollectMode=inactive-or-failed

[Socket]
ListenStream=${names.socket(verb)}
SocketUser=root
SocketGroup=${group}
SocketMode=0660
Accept=yes
MaxConnections=4
Backlog=4
TriggerLimitIntervalSec=10s
TriggerLimitBurst=20
RemoveOnStop=yes

[Install]
WantedBy=sockets.target
`,
            service: `[Unit]
Description=Boilerplate control: ${verb} ${unit} (${project}) — one connection
CollectMode=inactive-or-failed

[Service]
Type=oneshot
ExecStart=${helper} ${names.instance} ${unit} ${verb}
StandardInput=null
StandardOutput=socket
StandardError=journal
TimeoutStartSec=120
NoNewPrivileges=yes
PrivateTmp=yes
ProtectHome=yes
ProtectSystem=strict
ReadWritePaths=${CONTROL_ROOT}
RestrictAddressFamilies=AF_UNIX
CapabilityBoundingSet=
`,
        };
    }
    const tmpfiles = `# Boilerplate control directories for ${project}; sockets are created by their socket units.
d ${CONTROL_ROOT} 0755 root root -
d ${names.runtimeDirectory} 0750 root ${names.runtimeGroup} -
d ${names.operatorDirectory} 0750 root ${names.operatorGroup} -
f ${names.lock} 0600 root root -
`;
    return { identity: names.identity, names, metadata, service, sockets, tmpfiles };
}

// The helper prints one record; the client accepts exactly one valid record.
export function parseControlRecord(text) {
    if (typeof text !== "string" || Buffer.byteLength(text) > RECORD_MAX_BYTES) return null;
    const lines = text.split("\n").filter((line) => line.length > 0);
    if (lines.length !== 1) return null;
    const record = {};
    for (const pair of lines[0].split(" ")) {
        const at = pair.indexOf("=");
        if (at <= 0) return null;
        const key = pair.slice(0, at);
        const value = pair.slice(at + 1);
        if (!RECORD_KEYS.includes(key) || Object.hasOwn(record, key) || !/^[A-Za-z0-9_./:@-]*$/.test(value)) return null;
        record[key] = value;
    }
    if (!RESULTS.includes(record.result) || !VERBS.includes(record.verb) || !record.unit) return null;
    return record;
}

export function exitCodeFor(record) {
    if (!record) return EXIT_CODES["no-record"];
    return EXIT_CODES[record.result] ?? EXIT_CODES.failed;
}
