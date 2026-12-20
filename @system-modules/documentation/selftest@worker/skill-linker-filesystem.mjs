// @DOC Regression: shared skills synchronize to both agents without overwriting user skills.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import { syncProjectSkills } from "../run/syncSkills.mjs";

export default async function () {
    const temporary = path.join(ß.CWD, "runtime", "temporary");
    await fs.mkdir(temporary, { recursive: true });
    const cwd = await fs.mkdtemp(path.join(temporary, "skill-linker-"));
    const targets = [".claude/skills", ".agents/skills"];
    const source = path.join(cwd, "modules", "example", "skills", "example-skill");
    const modules = [{ repository: cwd, collection: "modules", module: "example" }];
    const original = "---\nname: example-skill\ndescription: Exercise shared skill synchronization.\n---\nOriginal instructions.\n";
    const sync = (dryRun = false) => syncProjectSkills({ cwd, modules, dryRun });
    try {
        await fs.mkdir(path.join(source, "references"), { recursive: true });
        await fs.writeFile(path.join(source, "SKILL.md"), original);
        await fs.writeFile(path.join(source, "references", "guide.md"), "Original reference");
        let report = await sync(true);
        assert.deepEqual(report.errors, []);
        for (const target of targets) {
            assert.deepEqual(report.targets[target].synced, ["example-skill"]);
            await assert.rejects(fs.stat(path.join(cwd, target)), { code: "ENOENT" });
        }
        report = await sync();
        assert.deepEqual(report.errors, []);
        for (const target of targets) {
            const dest = path.join(cwd, target, "example-skill");
            assert.match(await fs.readFile(path.join(dest, "SKILL.md"), "utf8"), /@generated skill-linker/);
            assert.equal(await fs.readFile(path.join(dest, "references", "guide.md"), "utf8"), "Original reference");
        }
        report = await sync();
        assert.deepEqual(report.synced, []);
        assert.deepEqual(report.unchanged, ["example-skill"]);

        await fs.writeFile(path.join(source, "SKILL.md"), original.replace("Original", "Updated"));
        await fs.unlink(path.join(source, "references", "guide.md"));
        await fs.writeFile(path.join(source, "references", "new.md"), "Updated reference");
        await sync();
        for (const target of targets) {
            const dest = path.join(cwd, target, "example-skill");
            assert.match(await fs.readFile(path.join(dest, "SKILL.md"), "utf8"), /Updated instructions/);
            await assert.rejects(fs.stat(path.join(dest, "references", "guide.md")), { code: "ENOENT" });
            assert.equal(await fs.readFile(path.join(dest, "references", "new.md"), "utf8"), "Updated reference");
        }

        // A temporarily invalid or thread-unloaded source is not an orphan.
        await fs.writeFile(path.join(source, "SKILL.md"), "broken frontmatter");
        report = await sync();
        assert.deepEqual(report.removed, []);
        for (const target of targets) await fs.access(path.join(cwd, target, "example-skill", "SKILL.md"));
        report = await syncProjectSkills({ cwd, modules: [] });
        assert.deepEqual(report.removed, []);
        await fs.writeFile(path.join(source, "SKILL.md"), original);
        await fs.symlink(path.join(source, "references"), path.join(source, "linked"));
        report = await sync();
        assert.ok(report.blocked.includes("example-skill"));
        assert.deepEqual(report.removed, []);
        await fs.unlink(path.join(source, "linked"));
        await fs.symlink(path.join(source, "references"), path.join(cwd, targets[0], "example-skill", "linked"));
        report = await sync();
        assert.ok(report.targets[targets[0]].blocked.includes("example-skill"));
        await fs.unlink(path.join(cwd, targets[0], "example-skill", "linked"));

        const codexSkill = path.join(cwd, ".agents/skills/example-skill");
        await fs.rm(codexSkill, { recursive: true });
        await fs.mkdir(codexSkill);
        await fs.writeFile(path.join(codexSkill, "SKILL.md"), "User-authored instructions");
        await fs.writeFile(path.join(source, "SKILL.md"), original);
        report = await sync();
        assert.deepEqual(report.targets[".agents/skills"].blocked, ["example-skill"]);
        assert.deepEqual(report.targets[".claude/skills"].synced, ["example-skill"]);
        assert.equal(await fs.readFile(path.join(codexSkill, "SKILL.md"), "utf8"), "User-authored instructions");

        await fs.rm(codexSkill, { recursive: true });
        await fs.symlink(source, codexSkill, "dir");
        report = await sync();
        assert.deepEqual(report.targets[".agents/skills"].blocked, ["example-skill"]);
        assert.equal(await fs.readFile(path.join(source, "SKILL.md"), "utf8"), original);
        assert.equal(await fs.readlink(codexSkill), source);

        await fs.unlink(codexSkill);
        await sync();
        for (const target of targets) {
            const user = path.join(cwd, target, "personal-skill");
            await fs.mkdir(user);
            await fs.writeFile(path.join(user, "SKILL.md"), "Keep my instructions");
        }
        await fs.rm(source, { recursive: true });
        report = await sync(true);
        for (const target of targets) {
            assert.deepEqual(report.targets[target].removed, ["example-skill"]);
            assert.ok((await fs.stat(path.join(cwd, target, "example-skill"))).isDirectory());
        }
        await sync();
        for (const target of targets) {
            await assert.rejects(fs.stat(path.join(cwd, target, "example-skill")), { code: "ENOENT" });
            assert.equal(await fs.readFile(path.join(cwd, target, "personal-skill", "SKILL.md"), "utf8"), "Keep my instructions");
        }
    } finally {
        await fs.rm(cwd, { recursive: true, force: true });
    }
}
