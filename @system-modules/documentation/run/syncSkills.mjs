// @DOC Skill-linker: publishes module-owned skills to .claude/skills and .agents/skills.
// Both destinations use generated copies with one module-owned source. SKILL.md receives
// an "@generated skill-linker" marker after its frontmatter; generated copies whose source
// vanished are removed; entries without the marker are hand-authored and never touched.
// Returns a report and never logs — logging is the caller's concern. dryRun computes the same
// report without writing, so selftests can assert structural validity. Inside a Git work tree
// it writes or removes only paths that are git-ignored and untracked; anything else — including
// a Git failure there — blocks that skill and is reported (outside a work tree, no Git check).
// The parts are in the module's include/: the sources (skillSources.mjs), the git guard
// (skillGitGuard.mjs) and one destination's sync and orphan cleanup (skillTargetSync.mjs).
import { collectSources } from "../include/skillSources.mjs";
import { gitGuard } from "../include/skillGitGuard.mjs";
import { syncTarget } from "../include/skillTargetSync.mjs";

// Explicit inputs let offline tooling and filesystem regressions use the same linker as doctag.
export async function syncProjectSkills({ cwd, modules, dryRun = false }) {
    const { sources, errors } = await collectSources({ cwd, modules });
    const targets = {};
    const destinations = [".claude/skills", ".agents/skills"];
    const guard = await gitGuard(cwd, destinations);
    for (const target of destinations) {
        targets[target] = await syncTarget({ cwd, target, sources, dryRun, guard });
    }
    const report = { targets, errors: [...errors], dryRun };
    for (const key of ["synced", "unchanged", "removed", "blocked"]) {
        report[key] = [...new Set(Object.values(targets).flatMap((target) => target[key]))];
    }
    // A source changed in either destination is not globally unchanged.
    report.unchanged = report.unchanged.filter((name) => !report.synced.includes(name) && !report.blocked.includes(name));
    report.errors.push(...Object.values(targets).flatMap((target) => target.errors));
    return report;
}

export default async function ({ dryRun = false } = {}) {
    const modules = ß.ModuleManager.listModules().map((module) => {
        const context = ß.ModuleManager.getModuleContext(module);
        return { repository: context.repository, collection: context.collection, module };
    });
    return await syncProjectSkills({ cwd: ß.CWD, modules, dryRun });
}
