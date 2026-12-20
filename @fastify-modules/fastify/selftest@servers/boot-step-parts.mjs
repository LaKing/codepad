// @DOC Selftest: boot step #5000's parts in boot-phases.log run from prelude to remainder without gaps and sum exactly to its boot.log elapsedMs.
/* global ß */
// Records: core/boot-phases.mjs. Tolerance for the sum: 0 ms. The parts' boundaries and the step's elapsedMs are differences of the
// same rounded performance.now() samples (boot-manager.mjs takes t0 and tEnd once, the parts start at round(t0) and end at
// round(tEnd)), so the sum is exact integer arithmetic. A hook is rounded on its own, so the hooks of a part may exceed that part by at
// most 1 ms each.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const NAMED = ["fastify-hooks", "relation-prepare", "after", "route-hooks", "error-handlers", "listen", "publish-port"];

function read(file) {
    return fs
        .readFileSync(file, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line));
}

export default async function bootStepParts() {
    const step = read(path.join(ß.BPLOG, "boot.log")).find((r) => r.sequence === 5000 && r.resource === "@fastify-modules/fastify");
    assert.ok(step, "boot.log holds the record of step #5000 (@fastify-modules/fastify)");
    const records = read(path.join(ß.BPLOG, "boot-phases.log")).filter((r) => r.sequence === 5000 && r.resource === step.resource);
    const parts = records.filter((r) => r.kind === "step-part");
    const shown = parts.map((p) => p.part + "=" + p.elapsedMs).join(" ");

    assert.equal(parts[0]?.part, "prelude", "the parts start with prelude: " + shown);
    assert.equal(parts.at(-1).part, "remainder", "the parts end with remainder: " + shown);
    for (let i = 1; i < parts.length; i++) assert.equal(parts[i].startMs, parts[i - 1].endMs, "part " + parts[i].part + " starts where the previous ended: " + shown);
    for (const name of NAMED)
        assert.ok(
            parts.some((p) => p.part === name && !p.failed),
            "part " + name + " is recorded: " + shown,
        );

    const sum = parts.reduce((total, p) => total + p.elapsedMs, 0);
    assert.equal(sum, step.elapsedMs, "the parts sum to the step's elapsedMs (tolerance 0 ms): " + shown);

    const hookLines = [];
    for (const name of ["fastify-hooks", "route-hooks"]) {
        const part = parts.find((p) => p.part === name);
        const hooks = records.filter((r) => r.kind === "hook" && r.part === name);
        const total = hooks.reduce((t, h) => t + h.elapsedMs, 0);
        assert.ok(total <= part.elapsedMs + hooks.length, name + ": hooks " + total + " ms within the part's " + part.elapsedMs + " ms + 1 ms each");
        hookLines.push(...hooks);
    }
    const slowest = hookLines
        .sort((a, b) => b.elapsedMs - a.elapsedMs)
        .slice(0, 3)
        .map((h) => h.hook + " " + h.elapsedMs);
    return ß.selftest.note("#5000 " + step.elapsedMs + " ms: " + shown + "; slowest hooks: " + slowest.join(", "));
}
