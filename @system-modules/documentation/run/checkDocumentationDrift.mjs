// @DOC Flags module.md files whose last git commit trails their module's code commits
// by more than a threshold — a cheap staleness detector for module-level documentation.
// One `git log --format=%ct --name-only` walk builds a path → last-commit-time map
// (no per-module git spawns); a module is flagged when its newest non-markdown file
// was committed more than `thresholdDays` after its module.md. Drift here does not
// prove the doc is wrong — it marks where to look first.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import fs from "node:fs";

const execFileAsync = promisify(execFile);

export default async function ({ thresholdDays = 30 } = {}) {
    // Deployed runtime directories are symlink uplinks without .git (only the
    // dev checkout carries history). Drift detection is meaningless there —
    // report a skip instead of erroring on `git log`.
    if (!fs.existsSync(path.join(ß.CWD, ".git"))) return { skipped: "not a git repository", stale: [], missing: [], thresholdDays };

    const threshold = thresholdDays * 24 * 60 * 60;

    // Newest-first log: the first occurrence of a path is its last commit time.
    const { stdout } = await execFileAsync("git", ["log", "--format=%ct", "--name-only", "--no-renames"], {
        cwd: ß.CWD,
        maxBuffer: 256 * 1024 * 1024,
    });

    const lastCommit = new Map();
    let timestamp = 0;
    for (const line of stdout.split("\n")) {
        if (!line) continue;
        if (/^\d+$/.test(line)) {
            timestamp = Number(line);
            continue;
        }
        if (!lastCommit.has(line)) lastCommit.set(line, timestamp);
    }

    const stale = [];
    const missing = [];

    for (const module of ß.ModuleManager.listModules()) {
        const context = ß.ModuleManager.getModuleContext(module);
        const moduleRel = path.relative(ß.CWD, path.join(context.repository, context.collection, module));
        const prefix = moduleRel + "/";
        const docKey = prefix + "module.md";

        let codeTime = 0;
        let newestFile = "";
        for (const [file, time] of lastCommit) {
            if (!file.startsWith(prefix)) continue;
            if (file.endsWith(".md")) continue;
            if (time > codeTime) {
                codeTime = time;
                newestFile = file.substring(prefix.length);
            }
        }
        if (!codeTime) continue; // no committed code — nothing to compare against

        const docTime = lastCommit.get(docKey);
        if (!docTime) {
            // Never committed; an on-disk module.md is brand new (unknown drift), skip it.
            const exists = await ß.fs.isFile(path.join(ß.CWD, docKey));
            if (!exists) missing.push({ collection: context.collection, module });
            continue;
        }

        if (codeTime - docTime > threshold) {
            const lagDays = Math.round((codeTime - docTime) / (24 * 60 * 60));
            stale.push({ collection: context.collection, module, lagDays, newestFile });
        }
    }

    stale.sort((a, b) => b.lagDays - a.lagDays);

    // Per-module lines are a redundant console echo of var/doc-drift.md (the canonical
    // report the doctag thread writes each boot). Demoted to debug so a normal boot shows
    // only the one-line summary below; run with the `debug` arg (or read doc-drift.md) for
    // the full list. This was ~30 yellow lines flooding project.log every boot.
    for (const s of stale) this.debug("doc-drift:", s.collection + "/" + s.module, "module.md is " + s.lagDays + "d behind code (newest: " + s.newestFile + ")");
    for (const m of missing) this.debug("doc-drift:", m.collection + "/" + m.module, "has no module.md");
    this.msg("doc-drift: " + stale.length + " stale, " + missing.length + " missing module.md files (threshold " + thresholdDays + "d)");

    return { stale, missing, thresholdDays };
}
