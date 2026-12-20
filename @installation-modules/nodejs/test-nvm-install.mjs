// @DOC Exercise nvm-install.sh's install child shell without root, package downloads or real nvm state.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// The child shell is the single-quoted body nvm-install.sh hands to `runuser -l`; it is run here as the current user.
const source = fs.readFileSync(fileURLToPath(new URL("nvm-install.sh", import.meta.url)), "utf8");
const body = source.split("if ! runuser -l \"$target_user\" -c '\n")[1].split("\n' _ \"$NODE_MAJOR\"; then")[0];
const nvmStub = `nvm() {
    case "$1" in
        version) printf 'N/A\\n' ;;
        version-remote) printf 'v22.23.2\\n' ;;
        install)
            [ "$2" = 22 ] || return 64
            [ "$INSTALL_TEST_FAIL" = 0 ] || return 7
            if [ ! -e "$NVM_DIR/alias/default" ]; then printf '%s\\n' "$2" > "$NVM_DIR/alias/default"; fi
            ;;
        *) return 65 ;;
    esac
}
`;

for (const [existing, fail] of [
    [false, false],
    [true, false],
    [true, true],
]) {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "nvm-install-test-"));
    try {
        const alias = path.join(home, ".nvm/alias/default");
        fs.mkdirSync(path.dirname(alias), { recursive: true });
        if (existing) fs.writeFileSync(alias, "26\n");
        fs.writeFileSync(path.join(home, ".nvm/nvm.sh"), nvmStub);
        const result = spawnSync("/bin/bash", ["-c", body, "_", "22"], { env: { ...process.env, HOME: home, INSTALL_TEST_FAIL: fail ? "1" : "0" }, encoding: "utf8" });
        assert.equal(result.status, fail ? 7 : 0, result.stderr);
        assert.equal(fs.existsSync(alias), existing);
        if (existing) assert.equal(fs.readFileSync(alias, "utf8"), "26\n");
    } finally {
        fs.rmSync(home, { recursive: true, force: true });
    }
}
process.stdout.write("3 nvm installer scenarios passed\n");
