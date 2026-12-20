#!/usr/bin/env node
// @DOC Offline test of the selftest observation of a test that has a process to itself: the only way to a `complete` record, and how a reader tells a clean test from one with an input that no seam sees.
//
// Each case is a child process of this file (--alone=<case> --out=FILE) and gives its stream in a file.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isInstrumentationComplete, missingProof, readObservations, UNOBSERVED } from "./selftest-observation.mjs";
import { boot, clean, observe, SECRET } from "./test-selftest-observation-fixture.mjs";

const SELF = fileURLToPath(import.meta.url);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "selftest-observation-"));
const stateFile = path.join(tmp, "SENTINEL-state.txt");

// The three fixtures of the guide: a reader tells the second one from the first, and cannot tell the third.
const ALONE = {
    clean,
    process: async (self) => {
        await clean(self);
        const child = spawn(process.execPath, ["-e", ""], { stdio: "ignore" });
        await new Promise((resolve) => child.once("close", resolve));
    },
    file: async (self) => {
        await clean(self);
        assert.equal(fs.readFileSync(stateFile, "utf8"), SECRET);
    },
};

function alone(name) {
    const out = path.join(tmp, name + ".json");
    const { status, stderr } = spawnSync(process.execPath, [SELF, "--alone=" + name, "--out=" + out], { encoding: "utf8" });
    assert.equal(status, 0, "case " + name + ": " + stderr);
    return fs.readFileSync(out, "utf8");
}

async function closedProcess() {
    const [first, withProcess, withFile] = ["clean", "process", "file"].map((name) => readObservations(alone(name)));
    const own = first.records[0];
    assert.deepEqual([first.final, own.status, own.process, own.gaps, own.taints], [true, "complete", { earlier: 0, during: 0 }, [], []]);
    assert.equal(isInstrumentationComplete(own), true);
    assert.deepEqual(missingProof(own), [...UNOBSERVED, "fixture-content:tracked:tester/fixtures#1"].sort());
    assert.deepEqual(missingProof(own, [...UNOBSERVED, "fixture-content"]), []);
    assert.deepEqual([withProcess.records[0].status, withProcess.records[0].gaps.map(({ code }) => code)], ["partial", ["external:process"]]);
    assert.equal(withFile.records[0].status, "complete");
    assert.deepEqual(missingProof(withFile.records[0], [...UNOBSERVED.filter((name) => name !== "file-read"), "fixture-content"]), ["file-read"]);
    assert.equal(fs.readFileSync(path.join(tmp, "file.json"), "utf8").includes("SENTINEL"), false);
}

const option = (name) => process.argv.find((arg) => arg.startsWith("--" + name + "="))?.slice(name.length + 3);
try {
    fs.writeFileSync(stateFile, SECRET);
    await boot(tmp);
    if (option("alone")) {
        const { results, text } = await observe({ "m/a": ALONE[option("alone")] });
        assert.equal(results[0].pass, true, results[0].error);
        fs.writeFileSync(option("out"), text);
    } else {
        await closedProcess();
        console.log("test-selftest-observation-alone OK");
    }
} finally {
    fs.rmSync(tmp, { recursive: true, force: true });
}
