#!/usr/bin/env node
// @DOC Boot-free run of the skill linker: publishes the module-owned skills of one project root to .claude/skills and .agents/skills.
//
// The doctag thread runs the same linker, but never in a source container, where the assistants read the copies.
// @boilerplate/checkpoint.sh therefore runs this after its commit; the copies are git-ignored, so the order does not matter.
// The rules (generated marker, git guard, orphan cleanup) are in @system-modules/documentation/run/syncSkills.mjs.
// Decision: the modules come from check-module-names.mjs's inventory with the root as repository, not the realpath of
// a linked collection, so the source path in a copy's marker is the project's own path, as in a doctag run.
//
// Usage: node @boilerplate/tooling/sync-skills.mjs [--check] [<root>]
//   --check  writes nothing; a stale copy exits 1
//
// Exit codes: 0 the copies are current, 1 a skill is blocked or invalid (or, with --check, stale),
// 2 a wrong argument, or the tree could not be inventoried (nothing written).

import path from "node:path";
import { syncProjectSkills } from "../../@system-modules/documentation/run/syncSkills.mjs";
import { inventory } from "./check-module-names.mjs";

const args = process.argv.slice(2);
const check = args.includes("--check");
const roots = args.filter((arg) => arg !== "--check");
if (roots.length > 1 || roots.some((arg) => arg.startsWith("-"))) {
    process.stderr.write("usage: sync-skills.mjs [--check] [<root>]\n");
    process.exit(2);
}
const cwd = path.resolve(roots[0] ?? ".");
const { entries, failures } = inventory([cwd]);
if (failures.length > 0 || entries.length === 0) {
    process.stderr.write([...failures, "sync-skills: no usable module inventory in " + cwd + "; nothing written"].join("\n") + "\n");
    process.exit(2);
}
const modules = entries.map(({ root, collection, module }) => ({ repository: root, collection, module }));
const report = await syncProjectSkills({ cwd, modules, dryRun: check });
for (const error of report.errors) process.stderr.write("sync-skills: " + error + "\n");
const list = (names) => (names.length > 0 ? names.join(", ") : "none");
process.stdout.write(`skills ${check ? "stale" : "updated"}: ${list(report.synced)}; ${check ? "to remove" : "removed"}: ${list(report.removed)}; unchanged: ${report.unchanged.length}\n`);
process.exit(report.errors.length > 0 || (check && report.synced.length + report.removed.length > 0) ? 1 : 0);
