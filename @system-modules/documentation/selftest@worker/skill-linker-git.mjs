// @DOC Regression (audit 468): in a Git work tree the skill linker writes and removes only
// git-ignored, untracked paths, and a Git failure there blocks instead of writing. Each case
// builds its own repository; status is read only for .claude and .agents, so fixture edits
// under modules/ do not count. Case projectRules binds the project's own .gitignore.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { syncProjectSkills } from "../run/syncSkills.mjs";

function git(cwd, ...args) {
    return execFileSync("git", ["-c", "user.name=selftest", "-c", "user.email=selftest@localhost", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

export default async function () {
    try { git(ß.CWD, "--version"); } catch (error) { if (error.code === "ENOENT") return ß.selftest.skip("git unavailable"); throw error; }
    const temporary = path.join(ß.CWD, "runtime", "temporary");
    await fs.mkdir(temporary, { recursive: true });
    const root = await fs.mkdtemp(path.join(temporary, "skill-linker-git-"));
    const original = "---\nname: example-skill\ndescription: Exercise guarded skill synchronization.\n---\nOriginal instructions.\n";
    const ignoreRules = "/.claude/skills/\n/.agents/skills/\n";
    const claude = ".claude/skills/example-skill/SKILL.md";
    const agents = ".agents/skills/example-skill/SKILL.md";
    async function fixture(name, gitignore) {
        const cwd = path.join(root, name);
        const source = path.join(cwd, "modules", "example", "skills", "example-skill");
        await fs.mkdir(source, { recursive: true });
        await fs.writeFile(path.join(source, "SKILL.md"), original);
        await fs.writeFile(path.join(cwd, ".gitignore"), gitignore);
        git(cwd, "init", "-q");
        git(cwd, "add", "-A");
        git(cwd, "commit", "-qm", "fixture");
        const modules = [{ repository: cwd, collection: "modules", module: "example" }];
        return { cwd, source, sync: () => syncProjectSkills({ cwd, modules }) };
    }
    // A committed generated copy in .claude/skills; .agents/skills stays untracked.
    async function tracked(name) {
        const f = await fixture(name, ignoreRules);
        assert.deepEqual((await f.sync()).errors, []);
        git(f.cwd, "add", "-f", claude);
        git(f.cwd, "commit", "-qm", "track a generated copy");
        return f;
    }
    // Only what the linker wrote: the fixture's own source edits are outside this pathspec.
    const destinationStatus = cwd => git(cwd, "status", "--porcelain", "--untracked-files=all", "--", ".claude", ".agents");
    // Each case builds its own fixture so a failure names exactly one property.
    const cases = {
        // 1. Ignored destinations: written, never tracked or untracked.
        async ignored() {
            const f = await fixture("ignored", ignoreRules);
            const report = await f.sync();
            assert.deepEqual(report.errors, []);
            assert.match(await fs.readFile(path.join(f.cwd, claude), "utf8"), /@generated skill-linker/);
            assert.equal(destinationStatus(f.cwd), "");
            assert.equal(git(f.cwd, "ls-files", "--", ".claude", ".agents"), "");
        },
        // 2. A tracked copy is never rewritten; the untracked destination still syncs.
        async trackedCopy() {
            const f = await tracked("tracked-copy");
            await fs.writeFile(path.join(f.source, "SKILL.md"), original.replace("Original", "Updated"));
            const report = await f.sync();
            assert.equal(destinationStatus(f.cwd), "", "linker changed a tracked path");
            assert.ok(report.targets[".claude/skills"].blocked.includes("example-skill"));
            assert.ok(report.errors.some(e => e.includes(claude)));
            assert.equal(await fs.readFile(path.join(f.cwd, claude), "utf8"), git(f.cwd, "show", "HEAD:" + claude));
            assert.match(await fs.readFile(path.join(f.cwd, agents), "utf8"), /Updated instructions/);
        },
        // 3. A destination that is not ignored is never written.
        async unignored() {
            const f = await fixture("unignored", "");
            const report = await f.sync();
            assert.equal(destinationStatus(f.cwd), "", "linker wrote an unignored path");
            assert.ok(report.errors.some(e => e.includes("not git-ignored")));
            for (const target of [".claude/skills", ".agents/skills"]) await assert.rejects(fs.stat(path.join(f.cwd, target)), { code: "ENOENT" });
        },
        // 4. A tracked orphan is not removed.
        async trackedOrphan() {
            const f = await tracked("tracked-orphan");
            await fs.rm(path.join(f.cwd, "modules"), { recursive: true });
            const report = await f.sync();
            assert.equal(destinationStatus(f.cwd), "", "linker removed a tracked path");
            assert.ok(!report.targets[".claude/skills"].removed.includes("example-skill"));
            assert.ok(report.errors.some(e => e.includes(claude)));
        },
        // 5. Git failing inside a work tree fails closed (a .git whose gitdir is gone).
        async gitFailure() {
            const f = await fixture("broken", ignoreRules);
            await fs.rm(path.join(f.cwd, ".git"), { recursive: true });
            await fs.writeFile(path.join(f.cwd, ".git"), "gitdir: " + path.join(root, "missing-gitdir") + "\n");
            const report = await f.sync();
            for (const target of [".claude/skills", ".agents/skills"]) await assert.rejects(fs.stat(path.join(f.cwd, target)), { code: "ENOENT" }, "linker wrote without a working git");
            assert.ok(report.errors.some(e => e.includes("cannot verify git status")));
        },
        // 6. The project's own rules cover both destinations.
        async projectRules() {
            let inside = false;
            try { inside = git(ß.CWD, "rev-parse", "--is-inside-work-tree").trim() === "true"; } catch { /* not a work tree */ }
            if (!inside) return;
            for (const probe of [".claude/skills/probe/SKILL.md", ".agents/skills/probe/SKILL.md"]) git(ß.CWD, "check-ignore", "--no-index", "-q", probe);
        },
    };
    try {
        for (const [name, run] of Object.entries(cases)) {
            try { await run(); } catch (error) { error.message = name + ": " + error.message; throw error; }
        }
    } finally {
        await fs.rm(root, { recursive: true, force: true });
    }
}
