// @DOC Selftest: build-output manifest verification + recoverable swap (include/build-output.mjs).
// Exercises the dependency-injected core with an in-memory fs: (1) valid reuse verifies; (2) a
// deleted chunk, (3) a modified chunk (same-size corruption AND size change), (4) an unexpected
// extra file, and (5) a malformed manifest all fail verification; (6) swap displaces + installs;
// (7) first build (nothing to displace) installs; (8) a first-rename failure leaves the live output
// untouched; (9) an install failure rolls the displaced output back; (10) install + rollback both
// failing invokes the recovery-required callback and rethrows; (11) EXDEV on displacement falls
// back to the same-filesystem sibling.
import { collectOutputs, verifyOutputs, swapBuildOutput } from "../include/build-output.mjs";

// ── In-memory fs: Map<absolutePath, Buffer>; directories are implicit. ──
function memfs(initial = {}) {
    const files = new Map();
    for (const [p, c] of Object.entries(initial)) files.set(p, Buffer.from(c));
    const list = (dir) => [...files.keys()].filter((p) => p.startsWith(dir.replace(/\/$/, "") + "/"));
    return {
        files,
        async readdir(dir, opts) {
            void opts;
            const base = dir.replace(/\/$/, "");
            const children = new Map(); // name -> isDir
            for (const p of list(base)) {
                const rest = p.slice(base.length + 1);
                const name = rest.split("/")[0];
                children.set(name, rest.includes("/"));
            }
            if (children.size === 0 && !files.has(base) && list(base).length === 0) {
                const err = new Error("ENOENT: " + base);
                err.code = "ENOENT";
                throw err;
            }
            return [...children.entries()].map(([name, isDir]) => ({ name, isDirectory: () => isDir, isFile: () => !isDir }));
        },
        async readFile(p) {
            if (!files.has(p)) {
                const err = new Error("ENOENT: " + p);
                err.code = "ENOENT";
                throw err;
            }
            return files.get(p);
        },
        async rename(from, to) {
            const moved = list(from);
            if (moved.length === 0 && !files.has(from)) {
                const err = new Error("ENOENT: " + from);
                err.code = "ENOENT";
                throw err;
            }
            for (const p of moved) {
                files.set(to + p.slice(from.length), files.get(p));
                files.delete(p);
            }
            if (files.has(from)) {
                files.set(to, files.get(from));
                files.delete(from);
            }
        },
        async rm(p, opts) {
            void opts;
            for (const q of list(p)) files.delete(q);
            files.delete(p);
        },
        async mkdir() {},
    };
}

function failing(fsi, method, matcher, error) {
    return {
        ...fsi,
        async [method](...args) {
            if (matcher(...args)) throw Object.assign(new Error(error.message || "injected"), error);
            return fsi[method](...args);
        },
    };
}

const BUNDLE = { "/out/index.html": "<html>app</html>", "/out/assets/app.js": "console.log(1)", "/out/assets/app.css": "body{}" };

export default async function () {
    // ── Manifest verification ──
    const fs1 = memfs(BUNDLE);
    const outputs = await collectOutputs("/out", fs1);
    if (outputs.length !== 3) throw new Error("collectOutputs: expected 3 files, got " + outputs.length);
    if (outputs.some((o) => !o.path || typeof o.size !== "number" || !/^[0-9a-f]{64}$/.test(o.sha256))) throw new Error("collectOutputs: malformed entry");

    // (1) valid reuse
    if (!(await verifyOutputs("/out", outputs, fs1)).ok) throw new Error("valid output must verify");

    // (2) deleted chunk
    const fsDel = memfs(BUNDLE);
    fsDel.files.delete("/out/assets/app.js");
    const del = await verifyOutputs("/out", outputs, fsDel);
    if (del.ok) throw new Error("a deleted chunk must fail verification");

    // (3a) same-size corruption → checksum mismatch
    const fsCor = memfs(BUNDLE);
    fsCor.files.set("/out/assets/app.js", Buffer.from("console.log(9)"));
    const cor = await verifyOutputs("/out", outputs, fsCor);
    if (cor.ok || !/checksum/.test(cor.reason)) throw new Error("same-size corruption must fail with a checksum mismatch, got: " + cor.reason);

    // (3b) size change → size mismatch
    const fsSize = memfs(BUNDLE);
    fsSize.files.set("/out/assets/app.js", Buffer.from("truncated"));
    const siz = await verifyOutputs("/out", outputs, fsSize);
    if (siz.ok || !/size/.test(siz.reason)) throw new Error("a size change must fail with a size mismatch, got: " + siz.reason);

    // (4) unexpected extra file
    const fsExtra = memfs(BUNDLE);
    fsExtra.files.set("/out/assets/injected.js", Buffer.from("evil()"));
    if ((await verifyOutputs("/out", outputs, fsExtra)).ok) throw new Error("an unexpected file must fail verification");

    // (5) malformed manifests
    for (const bad of [null, undefined, [], [{ path: "index.html" }], [{ path: "index.html", size: "x", sha256: "y" }]]) {
        if ((await verifyOutputs("/out", bad, fs1)).ok) throw new Error("malformed manifest must fail verification: " + JSON.stringify(bad));
    }

    // ── Recoverable swap ──
    // (6) normal swap: old displaced, new installed
    const fsSwap = memfs({ "/out/index.html": "old", "/tmpb/index.html": "new" });
    const r6 = await swapBuildOutput({ outDir: "/out", tmpDir: "/tmpb", previousDir: "/prev", fsi: fsSwap });
    if (r6.displacedTo !== "/prev") throw new Error("swap: expected displacement to /prev");
    if (String(fsSwap.files.get("/out/index.html")) !== "new") throw new Error("swap: new output not installed");
    if (String(fsSwap.files.get("/prev/index.html")) !== "old") throw new Error("swap: old output not preserved");

    // (7) first build — nothing to displace
    const fsFirst = memfs({ "/tmpb/index.html": "new" });
    const r7 = await swapBuildOutput({ outDir: "/out", tmpDir: "/tmpb", previousDir: "/prev", fsi: fsFirst });
    if (r7.displacedTo !== null) throw new Error("first build: nothing should be displaced");
    if (String(fsFirst.files.get("/out/index.html")) !== "new") throw new Error("first build: output not installed");

    // (8) displacement failure (non-ENOENT/EXDEV) → throws, live output untouched
    const fs8base = memfs({ "/out/index.html": "old", "/tmpb/index.html": "new" });
    const fs8 = failing(fs8base, "rename", (from) => from === "/out", { code: "EPERM", message: "injected EPERM" });
    let threw8 = false;
    try { await swapBuildOutput({ outDir: "/out", tmpDir: "/tmpb", previousDir: "/prev", fsi: fs8 }); } catch (e) { void e; threw8 = true; }
    if (!threw8) throw new Error("displacement failure must throw");
    if (String(fs8base.files.get("/out/index.html")) !== "old") throw new Error("displacement failure must leave the live output untouched");

    // (9) install failure → rollback restores the live output, error rethrown
    const fs9base = memfs({ "/out/index.html": "old", "/tmpb/index.html": "new" });
    const fs9 = failing(fs9base, "rename", (from) => from === "/tmpb", { code: "ENOSPC", message: "injected ENOSPC" });
    let threw9 = false;
    try { await swapBuildOutput({ outDir: "/out", tmpDir: "/tmpb", previousDir: "/prev", fsi: fs9 }); } catch (e) { void e; threw9 = true; }
    if (!threw9) throw new Error("install failure must rethrow");
    if (String(fs9base.files.get("/out/index.html")) !== "old") throw new Error("install failure must roll the old output back to the live path");
    if (String(fs9base.files.get("/tmpb/index.html")) !== "new") throw new Error("install failure must preserve the validated bundle in tmpDir");

    // (10) install + rollback both fail → recovery-required callback, original error rethrown
    const fs10base = memfs({ "/out/index.html": "old", "/tmpb/index.html": "new" });
    const fs10 = failing(fs10base, "rename", (from) => from === "/tmpb" || from === "/prev", { code: "EIO", message: "injected EIO" });
    let recovery = null;
    let thrown10 = null;
    try {
        await swapBuildOutput({ outDir: "/out", tmpDir: "/tmpb", previousDir: "/prev", fsi: fs10, onRecoveryRequired: (info) => { recovery = info; } });
    } catch (e) { thrown10 = e; }
    if (!thrown10) throw new Error("install+rollback failure must rethrow the install error");
    if (!recovery) throw new Error("install+rollback failure must invoke onRecoveryRequired");
    if (!recovery.installError || !recovery.rollbackError || recovery.displacedTo !== "/prev") throw new Error("recovery info incomplete: " + JSON.stringify(Object.keys(recovery)));
    if (String(fs10base.files.get("/tmpb/index.html")) !== "new") throw new Error("recovery case must preserve the validated bundle in tmpDir");

    // (11) EXDEV displacement → same-filesystem sibling fallback
    const fs11base = memfs({ "/out/index.html": "old", "/tmpb/index.html": "new" });
    const fs11 = failing(fs11base, "rename", (from, to) => from === "/out" && to === "/prev", { code: "EXDEV", message: "injected EXDEV" });
    const r11 = await swapBuildOutput({ outDir: "/out", tmpDir: "/tmpb", previousDir: "/prev", fsi: fs11 });
    if (r11.displacedTo !== "/out.previous") throw new Error("EXDEV must fall back to the sibling previous dir, got: " + r11.displacedTo);
    if (String(fs11base.files.get("/out/index.html")) !== "new") throw new Error("EXDEV fallback: new output not installed");
    if (String(fs11base.files.get("/out.previous/index.html")) !== "old") throw new Error("EXDEV fallback: old output not preserved at sibling");
}
