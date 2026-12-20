// @DOC Regression: a project's `.codepadignore` (include/projectExclusions.mjs) excludes exactly the directories it names, for
// the scanner (projectExclusion) and the watcher (the ERE handed to inotifywait) alike. The case it exists for is devpanel's run
// state: `issues/*/*/runs` must stop the watch-queue overflow without hiding a `runs` directory anywhere else.
//
// SAFE TO RUN ON A LIVE THREAD: it writes one temporary project under the OS temp directory, removes it, and drops its rules.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadProjectExclusions, projectExclusion, projectExclusionPatterns } from "../include/projectExclusions.mjs";

function assert(condition, message) {
    if (!condition) throw new Error("project-exclusions: " + message);
}

export default async function () {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "codepadignore-"));
    try {
        fs.writeFileSync(path.join(root, ".codepadignore"), "# devpanel run state\nissues/*/*/runs\n\nscratch-cache  # any depth\n../escape\n");
        const rules = loadProjectExclusions(root);
        assert(rules.length === 2, `expected 2 rules (the ../ one refused), got ${rules.length}`);

        // inotifywait reports a path inside an excluded directory with the trailing slash; the ERE here is plain enough for JS.
        const watcher = new RegExp(projectExclusionPatterns(root).join("|"));
        const cases = [
            ["issues/demo-project/2026-11-21-x/runs", "issues/*/*/runs"],
            ["gui/test/fixtures/legacy-staging-run/2026-11-05-cut/runs", null],
            ["issues/demo-project/runs", null],
            ["issues/a/b/runs-old", null],
            ["issues/a/b/c/runs", null],
            ["scratch-cache", "scratch-cache"],
            ["gui/deep/scratch-cache", "scratch-cache"],
        ];
        for (const [relative, expected] of cases) {
            const fullpath = path.join(root, relative);
            const rule = projectExclusion(fullpath);
            assert(rule === expected, `${relative}: scanner rule ${JSON.stringify(rule)}, expected ${JSON.stringify(expected)}`);
            assert(watcher.test(fullpath + "/inner/file") === Boolean(expected), `${relative}: the watcher pattern disagrees with the scanner`);
        }
        assert(projectExclusion("/elsewhere/issues/a/b/runs") === null, "a rule leaked outside its project");

        fs.rmSync(path.join(root, ".codepadignore"));
        assert(loadProjectExclusions(root).length === 0 && projectExclusion(path.join(root, "scratch-cache")) === null, "removing the file kept its rules");
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
        loadProjectExclusions(root);
    }
}
