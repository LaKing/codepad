// @DOC Selftest: module skills/ sources are structurally valid — SKILL.md present, frontmatter
// complete with name matching the directory, names unique across all modules, and no
// hand-authored .claude/skills or .agents/skills entry shadowing a module skill. Sync STATE (copies up to date)
// is deliberately not asserted: the doctag thread rewrites the copies on every boot in
// parallel with the tester, so content equality would race; structural validity is
// timing-independent.
export const treeWide = "validates the skills/ sources of every module (dry-run syncSkills) and fails on a malformed or duplicate skill anywhere";

export default async function () {
    const report = await this.run.syncSkills({ dryRun: true });
    if (report.errors.length) throw new Error("skill-linker: " + report.errors.join(" | "));
}
