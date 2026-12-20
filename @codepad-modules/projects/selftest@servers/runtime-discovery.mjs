// @DOC Regression test for runtime project discovery: a folder created after startup is activated by
// refresh, refused/failed folders are reported with a reason, one hung activation cannot stall the
// single-flight refresh (whatever PROJECT_ACTIVATION_TIMEOUT_MS says), and boot strictness splits by
// source (ß.PROJECTS strict, auto-discovered lenient, all-failed still fails).
//
// SAFE TO RUN ON A LIVE THREAD, by construction:
//   - every case drives a PRIVATE copy of the Projects store (a query-suffixed import gets its own
//     module instance and Maps), so the thread's real registry is never read or written;
//   - the loader is a stub: no watcher, no recursive scan, no child process;
//   - projectLoaded is stubbed with withStub, which answers only inside this test's async context,
//     so no Workspaces entry or Logs poller is created;
//   - fixtures live under randomly named mkdtemp directories and are removed at the end;
//   - the one deliberate đ (a failing configured project) is captured and asserted.
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";

export const once = "drives private Projects store copies with a stub loader and a stubbed hook; nothing depends on the thread it runs on";

const STORE = new URL("../store@servers/Projects.mjs", import.meta.url).href;
let copies = 0;

// A fresh, isolated instance of the real store module.
function freshStore() {
    // @import-reviewed loads this module's own store under a unique query so each case gets a private registry
    return import(`${STORE}?runtime-discovery=${process.pid}-${Date.now()}-${++copies}`);
}

function assert(condition, message) {
    if (!condition) throw new Error("runtime-discovery: " + message);
}

function deferred() {
    let resolve;
    const promise = new Promise((r) => (resolve = r));
    return { promise, resolve };
}

const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

// Stub loader: counts calls per project; `behaviour[project]` may throw or return a promise.
function stubLoader(behaviour = {}) {
    const calls = new Map();
    const loader = async ({ project }) => {
        calls.set(project, (calls.get(project) || 0) + 1);
        const b = behaviour[project];
        if (typeof b === "function") return await b();
    };
    return { ctx: { loader }, calls, behaviour };
}

export default async function () {
    const base = await fs.mkdtemp(path.join(os.tmpdir(), "cp-discovery-"));
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), "cp-discovery-outside-"));
    const loaded = [];
    const pending = []; // deferreds to release on the way out

    const hook = ß.hooks.projectLoaded;
    const withHook = (body) =>
        hook?.withStub
            ? hook.withStub(async ({ project }) => {
                  loaded.push(project);
              }, body)
            : body();

    let testError = null;
    try {
        await withHook(async () => {
            // ── AC1: a folder created after startup is activated by the next refresh ──────────────
            {
                const dir = path.join(base, "ac1");
                await fs.mkdir(path.join(dir, "a-project"), { recursive: true });
                const P = await freshStore();
                const { ctx } = stubLoader();
                const opts = { projectsdir: dir, discover: true, timeoutMs: 1000 };

                const first = await P.refresh.call(ctx, opts);
                assert(first.includes("a-project") && P.state("a-project") === "active", `pre-existing folder not activated: ${JSON.stringify(first)}`);

                await fs.mkdir(path.join(dir, "new-project"));
                const second = await P.refresh.call(ctx, opts);
                assert(JSON.stringify(second) === JSON.stringify(["new-project"]), `refresh should return only the new folder, got ${JSON.stringify(second)}`);
                assert(P.active().includes("new-project"), "new folder is not offered by active()");
                assert(!hook?.withStub || loaded.includes("new-project"), "projectLoaded was not fired for the new folder");
                assert(P.problems().length === 0, `healthy folders reported as problems: ${JSON.stringify(P.problems())}`);
            }

            // ── AC2 data path: refused and failed folders are reported with a reason ──────────────
            {
                const dir = path.join(base, "ac2");
                await fs.mkdir(path.join(dir, "good-project"), { recursive: true });
                await fs.mkdir(path.join(dir, "bad-project"));
                await fs.symlink(outside, path.join(dir, "link-project"));
                await fs.writeFile(path.join(dir, "file-project"), "not a directory");
                const P = await freshStore();
                const stub = stubLoader({
                    "bad-project": () => {
                        throw Object.assign(new Error("EACCES: permission denied, scandir (fixture)"), { code: "EACCES" });
                    },
                });
                const opts = { projectsdir: dir, discover: true, timeoutMs: 1000 };

                await P.refresh.call(stub.ctx, opts);
                const byName = Object.fromEntries(P.problems().map((p) => [p.project, p]));
                assert(P.state("good-project") === "active", "a bad sibling stopped a good project from activating");
                assert(byName["link-project"]?.state === "refused" && /outside/.test(byName["link-project"].reason), `out-of-tree symlink not refused with a reason: ${JSON.stringify(byName["link-project"])}`);
                assert(!byName["link-project"].reason.includes(outside), "the refusal reason leaks the symlink target");
                assert(byName["file-project"]?.state === "refused" && /not a directory/.test(byName["file-project"].reason), "a *-project file was not reported");
                assert(byName["bad-project"]?.state === "failed" && /EACCES/.test(byName["bad-project"].reason), `failed activation not reported: ${JSON.stringify(byName["bad-project"])}`);
                assert(P.state("bad-project") === "discovered" && !P.active().includes("bad-project"), "a failed project must stay discovered and unadvertised");

                delete stub.behaviour["bad-project"]; // "fix the permissions"
                await P.refresh.call(stub.ctx, opts);
                assert(P.state("bad-project") === "active", "a fixed folder was not activated by the next refresh");
                assert(!P.problems().some((p) => p.project === "bad-project"), "the fixed folder is still reported");
            }

            // ── AC3: one hung activation does not stall the single-flight refresh ─────────────────
            {
                const dir = path.join(base, "ac3");
                await fs.mkdir(path.join(dir, "hung-project"), { recursive: true });
                await fs.mkdir(path.join(dir, "ok-project"));
                const P = await freshStore();
                const gate = deferred();
                pending.push(gate);
                const stub = stubLoader({ "hung-project": () => gate.promise });
                const opts = { projectsdir: dir, discover: true, timeoutMs: 200 };

                const t0 = Date.now();
                await P.refresh.call(stub.ctx, opts);
                const elapsed = Date.now() - t0;
                assert(elapsed < 200 + 2000, `refresh with a hung loader took ${elapsed} ms against a 200 ms bound`);
                assert(P.state("ok-project") === "active", "a sibling of the hung project was not activated");
                assert(P.state("hung-project") === "loading", `hung project should stay loading, is ${P.state("hung-project")}`);
                assert(P.problems().some((p) => p.project === "hung-project" && p.state === "activating"), "hung project not reported as activating");

                await fs.mkdir(path.join(dir, "late-project"));
                await P.refresh.call(stub.ctx, opts);
                assert(P.state("late-project") === "active", "a folder created after the stall was not picked up");
                assert(stub.calls.get("hung-project") === 1, `hung project activated ${stub.calls.get("hung-project")} times — a duplicate watcher`);

                const firedBefore = loaded.filter((p) => p === "hung-project").length;
                gate.resolve();
                await tick();
                assert(P.state("hung-project") === "active", "the stalled loader's late completion did not activate the project");
                assert(stub.calls.get("hung-project") === 1, "late completion caused a second activation");
                assert(!hook?.withStub || loaded.filter((p) => p === "hung-project").length === firedBefore + 1, "projectLoaded did not fire exactly once on late completion");
                assert(!P.problems().some((p) => p.project === "hung-project"), "an activated project is still reported");
            }

            // ── AC3: an invalid bound never makes refresh unbounded ───────────────────────────────
            {
                for (const v of [0, -1, "", "abc", NaN, Infinity, 2 ** 31])
                    assert((await freshStore()).activationBound(v) === 20000, `activationBound(${String(v)}) should fall back to 20000`);
                const P0 = await freshStore();
                assert(P0.activationBound(200) === 200 && P0.activationBound("5000") === 5000 && P0.activationBound(undefined) === 20000, "valid bounds are not passed through");

                const values = [0, -1, "", "abc"];
                const runs = await Promise.all(
                    values.map(async (v, i) => {
                        const dir = path.join(base, `bound-${i}`);
                        await fs.mkdir(path.join(dir, "hung-project"), { recursive: true });
                        const P = await freshStore();
                        const gate = deferred();
                        pending.push(gate);
                        const stub = stubLoader({ "hung-project": () => gate.promise });
                        const t0 = Date.now();
                        await P.refresh.call(stub.ctx, { projectsdir: dir, discover: true, timeoutMs: v });
                        return { v, P, stub, dir, gate, elapsed: Date.now() - t0 };
                    }),
                );
                for (const { v, P, elapsed } of runs) {
                    assert(elapsed < 20000 + 5000, `timeoutMs ${JSON.stringify(v)}: refresh took ${elapsed} ms`);
                    assert(P.state("hung-project") === "loading", `timeoutMs ${JSON.stringify(v)}: hung project is ${P.state("hung-project")}`);
                    assert(P.problems().some((p) => p.project === "hung-project" && p.state === "activating"), `timeoutMs ${JSON.stringify(v)}: hung project not reported`);
                }
                const again = runs[0];
                const t1 = Date.now();
                await again.P.refresh.call(again.stub.ctx, { projectsdir: again.dir, discover: true, timeoutMs: again.v });
                assert(Date.now() - t1 < 2000, "a second refresh waited on the already-hung project again");
                assert(again.stub.calls.get("hung-project") === 1, "a second refresh re-activated the hung project");
                for (const r of runs) r.gate.resolve();
                await tick();
            }

            // ── AC5/AC6/AC7: boot strictness splits by source ─────────────────────────────────────
            {
                const failing = () => {
                    throw new Error("EACCES: permission denied (fixture)");
                };

                // AC5: a configured project that fails still fails boot.
                const dirC = path.join(base, "configured-project");
                await fs.mkdir(dirC, { recursive: true });
                const PC = await freshStore();
                PC.adopt({ "configured-project": { root: dirC } });
                const { result: thrown, errors } = await ß.selftest.captureErrors(async () => {
                    try {
                        await PC.ensureLoaded.call(stubLoader({ "configured-project": failing }).ctx, { strict: true });
                        return null;
                    } catch (err) {
                        return err;
                    }
                });
                assert(thrown && /configured-project/.test(thrown.message), "a failing ß.PROJECTS project did not fail strict boot");
                assert(errors.some((e) => e.source === "đ"), "the configured failure was not reported through đ");

                // AC6: one unreadable discovered folder among good ones does not stop boot.
                const dirD = path.join(base, "boot-mixed");
                await fs.mkdir(path.join(dirD, "fine-project"), { recursive: true });
                await fs.mkdir(path.join(dirD, "locked-project"));
                const PD = await freshStore();
                await PD.load({ projectsdir: dirD });
                await PD.ensureLoaded.call(stubLoader({ "locked-project": failing }).ctx, { strict: true });
                assert(PD.state("fine-project") === "active", "the readable discovered project did not activate at boot");
                assert(PD.state("locked-project") === "discovered" && !PD.active().includes("locked-project"), "the unreadable discovered folder must stay discovered and unadvertised");
                assert(PD.problems().some((p) => p.project === "locked-project" && p.state === "failed"), "the unreadable discovered folder is not reported");

                // AC7: discovery found projects and none activated — boot still fails.
                const dirA = path.join(base, "boot-allbad");
                await fs.mkdir(path.join(dirA, "only-project"), { recursive: true });
                const PA = await freshStore();
                await PA.load({ projectsdir: dirA });
                let allFailed = null;
                try {
                    await PA.ensureLoaded.call(stubLoader({ "only-project": failing }).ctx, { strict: true });
                } catch (err) {
                    allFailed = err;
                }
                assert(allFailed && /none of the 1 discovered/.test(allFailed.message), "boot did not fail when no discovered project activated");

                // Zero projects stays a serviceable boot.
                const dirE = path.join(base, "boot-empty");
                await fs.mkdir(dirE, { recursive: true });
                const PE = await freshStore();
                await PE.load({ projectsdir: dirE });
                await PE.ensureLoaded.call(stubLoader().ctx, { strict: true });
            }
        });
    } catch (e) {
        testError = e;
    }

    for (const gate of pending) gate.resolve();
    await tick();
    await fs.rm(base, { recursive: true, force: true });
    await fs.rm(outside, { recursive: true, force: true });
    if (testError) throw testError;
}
