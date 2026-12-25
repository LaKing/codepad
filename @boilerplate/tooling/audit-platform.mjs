// @DOC Inventory potential Linux dependencies in the framework and one optional application without reading instance state.
// Run from the framework root. With --files, print every matching source location for review. Matches are leads, including comments.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const checks = {
    kernel: /\/(?:proc|sys)\/|\bcgroup[s]?\b|\bgetconf\s+CLK_TCK\b/,
    services: /\b(?:systemctl|systemd[-\w]*|journalctl|loginctl|dnf|rpm|yum|firewall-cmd|semanage|restorecon|selinux|nspawn)\b/,
    tools: /\b(?:flock|setsid|pgrep|pkill|taskset|numactl|fuser|lscpu|lsblk|nproc|setpriv|runuser|chattr|ionice|prlimit|ip route|ss -[a-z]+)\b/,
    gnu: /\b(?:realpath|readlink|stat|timeout|sha256sum|md5sum|date|find|sed|grep|sort|xargs|cp|mv|mktemp)\s+(?:--|-[^- ][^ ]*\b)|\b(?:sha256sum|md5sum)\b|\bGLIBC_TUNABLES\b/,
    paths: /\/(?:srv|opt\/boilerplate|var\/(?:codepad|lib|run|log)|run\/(?:user|systemd)|etc\/(?:systemd|yum|dnf|sysconfig)|usr\/(?:sbin|lib64))\//,
    account: /\b(?:chown|useradd|groupadd|usermod|codepad:codepad|whoami|setfacl|chcon)\b/,
    binaries: /(?:linux-(?:x64|arm64)|\.so(?:\.|\b)|process\.platform\s*[!=]==?\s*["']linux|\buname\b|\bLinux\b)/,
};
const areas = ["runtime", "tools", "install", "tests"];
function area(file) {
    if (/(^|\/)(?:selftest[^/]*|tester@dev|tests?|test-[^/]+|browser-scenarios)\//.test(file) || /(^|\/)test-[^/]+\.[ms]/.test(file)) return "tests";
    if (/^@installation-modules\/(?!mongodb\/(?:runtime|provision|ownership-gate|version-policy|cache-policy|darwin)|certificates\/ensure)/.test(file)) return "install";
    if (/(^|\/)(?:install[-.]|dnf\.sh$|toolchain\.sh$|build-darwin\.sh$)/.test(file)) return "install";
    if (/^(?:tooling\/|[^/]+\.sh$)|\/(?:tooling|scripts?)\/|^@boilerplate\/(?:checkpoint|commit|push|deploy|install|service|setuplib|lib)\b/.test(file)) return "tools";
    if (/^[^/]+-modules\/[^/]+\/(?:restore|open-port|build-[^/]+|fox-[^/]+|month-closing)\.sh$/.test(file)) return "tools";
    return "runtime";
}

function inventory(root, application = false) {
    const prefix = application ? "app" : "framework";
    const source = execFileSync("git", ["ls-files", "-zc", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
    const files = source.split("\0").filter((file) => {
        if (!/\.(?:mjs|cjs|js|sh|vue|c|service)$/.test(file) || file.endsWith("/audit-platform.mjs")) return false;
        if (/(^|\/)(?:node_modules|\.git|dist|\.cache|secrets|datastore|runtime|vendor|build)\//.test(file)) return false;
        if (application && file.startsWith("@")) return false;
        return /^(?:@boilerplate\/|@?[\w-]+-(?:modules|loaders|general)\/|tooling\/|[^/]+$)/.test(file);
    });
    let count = 0;
    const table = Object.fromEntries(Object.keys(checks).map((key) => [key, [0, 0, 0, 0]]));
    const total = [0, 0, 0, 0];
    for (const file of files) {
        const source = path.join(root, file);
        if (!fs.lstatSync(source, { throwIfNoEntry: false })?.isFile()) continue;
        count++;
        const lines = fs.readFileSync(source, "utf8").split("\n");
        const index = areas.indexOf(area(file));
        const matched = new Set();
        for (const [key, rule] of Object.entries(checks)) {
            const locations = [];
            lines.forEach((line, i) => { if (rule.test(line)) locations.push(i + 1); });
            if (!locations.length) continue;
            matched.add(key);
            table[key][index]++;
            if (process.argv.includes("--files")) process.stdout.write([prefix, areas[index], key, file + ":" + locations.join(",")].join("\t") + "\n");
        }
        if (matched.size) total[index]++;
    }
    process.stdout.write(JSON.stringify({ prefix, count, areas, total, table }, null, process.argv.includes("--files") ? 0 : 2) + "\n");
}

inventory(process.cwd());
const app = process.argv.indexOf("--app");
if (app !== -1) inventory(fs.realpathSync(process.argv[app + 1]), true);
