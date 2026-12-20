// @DOC Private config file storage for the config loader: read by format, publish a first-boot skeleton once across racing threads, keep directory 0700 and file 0600.
import fs from "node:fs";
import path from "node:path";

const CONFIG_DIR_MODE = 0o700;
const CONFIG_FILE_MODE = 0o600;

export function isJSON(filename) {
    return path.extname(filename).toLowerCase() === ".json";
}

export function loadConfigFile(configPath, json) {
    const raw = fs.readFileSync(configPath, "utf-8");
    if (json) return JSON.parse(raw);
    return raw.trim();
}

export function ensurePrivatePath(configPath) {
    if (process.platform === "win32") return;
    const dir = path.dirname(configPath);
    fs.mkdirSync(dir, { recursive: true, mode: CONFIG_DIR_MODE });
    const dirMode = fs.statSync(dir).mode & 0o777;
    if ((dirMode & 0o077) !== 0) fs.chmodSync(dir, CONFIG_DIR_MODE);
    if (!fs.existsSync(configPath)) return;
    const fileMode = fs.statSync(configPath).mode & 0o777;
    if ((fileMode & 0o077) !== 0 || (fileMode & 0o600) !== 0o600) {
        fs.chmodSync(configPath, CONFIG_FILE_MODE);
    }
}

export function writeConfigFile(configPath, value, json) {
    fs.mkdirSync(path.dirname(configPath), { recursive: true, mode: CONFIG_DIR_MODE });
    const payload = json ? JSON.stringify(value, null, 4) + "\n" : value !== null && value !== undefined ? String(value) : "";
    // Temp-write + rename: on a first boot every thread races to create the
    // missing skeletons. An exclusive hard link publishes one complete winner;
    // every caller reads that winner back, including generated signing keys.
    // Never replace a secret another thread already published.
    const tmpPath = configPath + "." + process.pid + ".tmp";
    fs.writeFileSync(tmpPath, payload, { mode: CONFIG_FILE_MODE });
    try {
        fs.linkSync(tmpPath, configPath);
    } catch (error) {
        if (error.code !== "EEXIST") throw error;
    } finally {
        fs.rmSync(tmpPath, { force: true });
    }
    ensurePrivatePath(configPath);
}
