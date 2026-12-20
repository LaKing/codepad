// @DOC Build-output manifest + recoverable swap logic — pure, dependency-injected fs
// (unit under test in selftest@worker/build-output; no vite import, safe on any thread).
//
// The OUTPUT manifest is what makes fingerprint reuse trustworthy: the input
// fingerprint proves the inputs haven't changed, the output manifest proves the
// generated bundle is still complete and intact. Reuse requires BOTH — a
// missing or corrupted chunk under an untouched index.html must force a
// rebuild, not a "reused" report.
//
// The swap is two renames and therefore NOT atomic as a whole: displacing the
// live output can succeed while installing the new one fails, leaving the
// public path absent. swapBuildOutput wraps both operations in one recovery
// block — on install failure it rolls the displaced output back; a rollback
// failure is reported as a distinct recovery-required condition (the validated
// bundle survives in tmpDir for manual recovery).
import { createHash } from "node:crypto";
import path from "node:path";

export const MANIFEST = ".build-manifest.json";

// Vite derives isProduction from NODE_ENV independently of its mode option.
export function buildProfile(mode, nodeEnv, debug) {
    const isProduction = nodeEnv === "production";
    if (mode !== (isProduction ? "production" : "development")) throw new Error("Vite mode and NODE_ENV disagree");
    return { mode, isProduction, sourcemap: !isProduction && Boolean(debug) };
}

export function outputDigest(outputs) {
    return createHash("sha256").update(JSON.stringify(outputs)).digest("hex");
}

// Minimal fs surface used by these helpers; production passes node:fs/promises,
// tests pass an in-memory mock: { readdir, readFile, rename, mkdir, rm }.
// readdir is called with { withFileTypes: true } and must return entries
// carrying { name, isDirectory(), isFile() }.

async function walkFiles(fsi, dir, base, out) {
    const entries = await fsi.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) await walkFiles(fsi, full, base, out);
        else if (entry.isFile()) out.push(path.relative(base, full).split(path.sep).join("/"));
        else throw new Error("Unexpected non-regular build output: " + full);
    }
}

// Enumerate every regular output file except the manifest itself, hashing each:
// [{ path, size, sha256 }], sorted by path. `size` is byte length of content —
// derived from the same read as the hash, so the two can never disagree.
export async function collectOutputs(dir, fsi) {
    const names = [];
    await walkFiles(fsi, dir, dir, names);
    const outputs = [];
    for (const name of names.sort((a, b) => a.localeCompare(b))) {
        if (name === MANIFEST) continue;
        const content = await fsi.readFile(path.join(dir, name));
        outputs.push({ path: name, size: content.length, sha256: createHash("sha256").update(content).digest("hex") });
    }
    return outputs;
}

// Verify a directory against a stored manifest output list. Closed-world: the
// actual file set must EQUAL the manifest set (missing chunks fail, unexpected
// files fail), and every file must match size and checksum. Returns
// { ok: true } or { ok: false, reason } — malformed manifests are just !ok.
export async function verifyOutputs(dir, outputs, fsi) {
    if (!Array.isArray(outputs) || outputs.length === 0) return { ok: false, reason: "manifest has no output list" };
    for (const o of outputs) {
        if (!o || typeof o.path !== "string" || typeof o.size !== "number" || typeof o.sha256 !== "string") {
            return { ok: false, reason: "malformed manifest entry" };
        }
    }
    let actual;
    try {
        actual = await collectOutputs(dir, fsi);
    } catch (e) {
        return { ok: false, reason: "output enumeration failed: " + e.message };
    }
    const expected = new Map(outputs.map((o) => [o.path, o]));
    if (!expected.has("index.html") || expected.size !== outputs.length) return { ok: false, reason: "missing index.html or duplicate manifest entry" };
    if (actual.length !== expected.size) {
        const actualSet = new Set(actual.map((o) => o.path));
        const missing = [...expected.keys()].filter((p) => !actualSet.has(p));
        const unexpected = actual.filter((o) => !expected.has(o.path)).map((o) => o.path);
        return { ok: false, reason: "output file set mismatch" + (missing.length ? " — missing: " + missing.slice(0, 3).join(", ") : "") + (unexpected.length ? " — unexpected: " + unexpected.slice(0, 3).join(", ") : "") };
    }
    for (const o of actual) {
        const e = expected.get(o.path);
        if (!e) return { ok: false, reason: "unexpected output file: " + o.path };
        if (e.size !== o.size) return { ok: false, reason: "size mismatch: " + o.path };
        if (e.sha256 !== o.sha256) return { ok: false, reason: "checksum mismatch: " + o.path };
    }
    return { ok: true };
}

// The per-build reuse decision — the ONLY path by which a previous output may
// be reused. Existing files never qualify on their own: reuse requires the
// stored input fingerprint to equal the current one AND the closed-world output
// verification to pass. A promoted build also needs the output digest from the release receipt.
// Compare the named inputs too. A copied fingerprint must not mask a missing or inconsistent profile.
export async function reuseDecision({ outDir, fingerprint, inputs, expected, fsi }) {
    let manifest;
    try {
        manifest = JSON.parse(String(await fsi.readFile(path.join(outDir, MANIFEST))));
    } catch {
        manifest = null;
    }
    if (!manifest || typeof manifest !== "object") return { reuse: false, reason: "no readable output manifest" };
    if (typeof fingerprint !== "string" || manifest.fingerprint !== fingerprint) return { reuse: false, reason: "input fingerprint changed" + changedInputs(manifest.inputs, inputs) };
    if (inputs && (!manifest.inputs || typeof manifest.inputs !== "object" || changedInputs(manifest.inputs, inputs))) return { reuse: false, reason: "manifest inputs disagree with fingerprint" };
    if (!Array.isArray(manifest.outputs)) return { reuse: false, reason: "no output list" };
    const digest = outputDigest(manifest.outputs);
    if (expected && (expected.fingerprint !== fingerprint || expected.digest !== digest)) return { reuse: false, reason: "release receipt mismatch" };
    const verdict = await verifyOutputs(outDir, manifest.outputs, fsi);
    if (!verdict.ok) return { reuse: false, reason: "fingerprint matched but output failed verification: " + verdict.reason };
    return { reuse: true, digest };
}

function changedInputs(stored, current) {
    if (!stored || typeof stored !== "object" || !current || typeof current !== "object") return "";
    const names = [...new Set([...Object.keys(stored), ...Object.keys(current)])].filter((name) => stored[name] !== current[name]);
    return names.length ? " (" + names.sort().join(", ") + ")" : "";
}

// Replace the live output with the validated temporary build, recoverably.
//
//   1. Displace outDir → previousDir (ENOENT = first build, nothing to displace;
//      EXDEV = previousDir is on a different filesystem — fall back to the
//      same-filesystem sibling outDir + ".previous", where rename IS atomic).
//   2. Install tmpDir → outDir. On failure, roll the displaced output back so
//      the public path is never left absent.
//
// Returns { displacedTo } (null when nothing was displaced). On install
// failure the original error is rethrown after rollback; if the rollback
// ALSO fails, onRecoveryRequired(info) is invoked first — the caller must log
// this prominently (live path absent; validated bundle still in tmpDir).
export async function swapBuildOutput({ outDir, tmpDir, previousDir, fsi, onRecoveryRequired }) {
    let displacedTo = null;
    try {
        await fsi.rename(outDir, previousDir);
        displacedTo = previousDir;
    } catch (err) {
        if (err.code === "EXDEV") {
            const sibling = outDir + ".previous";
            await fsi.rm(sibling, { recursive: true, force: true });
            await fsi.rename(outDir, sibling);
            displacedTo = sibling;
        } else if (err.code !== "ENOENT") {
            throw err; // live output untouched — plain failure, nothing to recover
        }
    }
    try {
        await fsi.rename(tmpDir, outDir);
    } catch (err) {
        if (displacedTo) {
            try {
                await fsi.rename(displacedTo, outDir);
            } catch (rollbackErr) {
                if (onRecoveryRequired) onRecoveryRequired({ outDir, tmpDir, displacedTo, installError: err, rollbackError: rollbackErr });
                throw err;
            }
        }
        throw err;
    }
    return { displacedTo };
}
