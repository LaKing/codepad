#!/usr/bin/env node
// @DOC Offline test of `selftest --observe=FILE`: the command of the guide works as it is printed, and a relative path or a file that --progress uses too is refused before a test runs.
/* global ß */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import command from "../../@system-modules/selftest-cli/hooks/clicmd.selftest.mjs";
import { readObservations } from "./selftest-observation.mjs";
import { boot, SECRET, world } from "./test-selftest-observation-fixture.mjs";

const GUIDE = fs.readFileSync(new URL("../documentation/selftest-observation.md", import.meta.url), "utf8");
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "selftest-observation-")));
const temporary = path.join(tmp, "runtime/temporary");
let ran = 0;

const answer = async (...args) => (await command({ args: ["selftest", ...args] })).selftest;

// Bash runs the printed block in the application's directory. `bash` and `node` are functions there that print their arguments, so
// the files are made as the guide says, and the arguments are those that the real command would get.
function printedCommand() {
    const block = /```bash\n([^`]*--observe=[^`]*)```/.exec(GUIDE)[1].replace("<FILTER>", "=m/a");
    const script = 'set -eu\nbash() { printf "%s\\0" "$@"; }\nnode() { :; }\n' + block;
    const { status, stdout, stderr } = spawnSync("bash", ["-c", script], { cwd: tmp, encoding: "utf8" });
    assert.equal(status, 0, stderr);
    const args = stdout.split("\0").slice(0, -1);
    return args.slice(args.indexOf("selftest") + 1);
}

async function documented() {
    const args = printedCommand();
    const text = await answer(...args);
    assert.ok(typeof text === "string" && text.includes("PASS m/a"), String(text));
    const stream = readObservations(fs.readFileSync(path.join(temporary, "observation.jsonl"), "utf8"));
    assert.deepEqual([stream.final, stream.records.map(({ key }) => key), ran], [true, ["m/a"], 1]);
    // No other place shows a form that the command refuses.
    for (const [, value] of GUIDE.matchAll(/--observe=(\S+)/g)) assert.match(value, /^(FILE|"\$PWD\/)/, value);
}

async function refused() {
    const file = path.join(temporary, "shared.jsonl");
    const other = path.join(temporary, "progress.log");
    const [symbolic, hard] = [path.join(temporary, "symbolic"), path.join(temporary, "hard")];
    fs.mkdirSync(temporary, { recursive: true });
    for (const name of [file, other]) fs.writeFileSync(name, "");
    fs.symlinkSync(file, symbolic);
    fs.linkSync(file, hard);
    ran = 0;
    for (const [args, reason] of [
        [["--observe=runtime/temporary/shared.jsonl"], /needs an absolute path/],
        [["--observe=" + file, "--progress=" + file], /two different files/],
        [["--observe=" + file, "--progress=" + symbolic], /two different files/],
        [["--observe=" + symbolic, "--progress=" + file], /two different files/],
        [["--observe=" + hard, "--progress=" + file], /two different files/],
        [["--observe=" + path.join(temporary, ".", "..", "temporary", "shared.jsonl"), "--progress=" + file], /two different files/],
    ]) {
        const error = await answer("=m/a", ...args);
        assert.ok(error instanceof Error && reason.test(error.message), args.join(" ") + ": " + error);
    }
    assert.deepEqual([ran, fs.readFileSync(file, "utf8"), ß.selftest.observer.active], [0, "", null], "a refused command runs and writes nothing");

    // With two files a failure is named in the progress only.
    world.bodies["m/a"] = () => Promise.reject(new Error(SECRET));
    assert.ok((await answer("=m/a", "--observe=" + file, "--progress=" + other)) instanceof Error);
    assert.ok(fs.readFileSync(other, "utf8").includes(SECRET) && !fs.readFileSync(file, "utf8").includes("SENTINEL"));
    assert.equal(readObservations(fs.readFileSync(file, "utf8")).final, true);
}

try {
    await boot(tmp);
    ß.RUNTIME = { root: path.join(tmp, "runtime") };
    world.bodies = { "m/a": async () => void ran++ };
    await documented();
    await refused();
    console.log("test-selftest-observation-cli OK");
} finally {
    fs.rmSync(tmp, { recursive: true, force: true });
}
