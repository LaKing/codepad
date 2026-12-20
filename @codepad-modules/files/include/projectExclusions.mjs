// @DOC Per-project exclusion rules from an optional `.codepadignore` at a project root: compiled matchers for the scanner and ERE fragments for inotifywait
// Exports: loadProjectExclusions, projectExclusion, projectExclusionPatterns. Used by store@servers/Files.mjs (exclusion, exclusionPattern).
//
// Decision: a file in the project, not another global rule. The global rules (Files.mjs) name one directory
// and apply to every project, so they cannot say "the `runs` directories of devpanel's issues" without also
// hiding every other `runs` directory, devpanel's own test fixtures included. A project that writes heavy
// machine state inside its checkout (devpanel's run worktrees, checks and scratch: thousands of events per
// second, enough to overflow the watch queue and force a full rescan again and again) names it here.
//
// Syntax, one rule per line, `#` starts a comment: a path relative to the project root, `*` matching exactly
// one path segment (`issues/*/*/runs`). A rule without a slash is a directory name at any depth inside this
// project. Matched lexically on the path as the scanner and the watcher spell it from the project root.
//
// Pitfall: the rules are read when the project's watcher starts (load) and at a manual rescan. inotifywait's
// exclude pattern is fixed for the life of the watcher, so an edited `.codepadignore` reaches the watcher only
// when it restarts (a codepad restart); until then the tree may list what the watcher no longer reports.
import fs from "node:fs";
import path from "node:path";

const FILE = ".codepadignore";
const rulesByRoot = new Map(); // resolved project root -> [{ rule, regex, ere }]

const reEscape = (s) => s.replace(/[.[\]{}()*+?^$|\\]/g, "\\$&");

function compile(rule) {
    const anchored = rule.includes("/");
    const segments = rule
        .replace(/^\/+|\/+$/g, "")
        .split("/")
        .filter(Boolean);
    if (!segments.length || segments.some((s) => s === "." || s === "..")) return null;
    const body = segments.map((s) => (s === "*" ? "[^/]+" : reEscape(s))).join("/");
    return { rule, anchored, body };
}

// Reads `<root>/.codepadignore` again; a missing or unreadable file means no project rules.
export function loadProjectExclusions(root) {
    const base = path.resolve(root);
    let text = "";
    try {
        text = fs.readFileSync(path.join(base, FILE), "utf8");
    } catch {
        rulesByRoot.delete(base);
        return [];
    }
    const rules = text
        .split("\n")
        .map((line) => line.replace(/#.*/, "").trim())
        .filter(Boolean)
        .map(compile)
        .filter(Boolean)
        .map(({ rule, anchored, body }) => ({
            rule,
            regex: new RegExp(anchored ? `^${body}$` : `(^|/)${body}$`),
            ere: anchored ? `^${reEscape(base)}/${body}/` : `^${reEscape(base)}/(.*/)?${body}/`,
        }));
    rulesByRoot.set(base, rules);
    return rules;
}

// The project rule excluding the directory at `fullpath`, as written in the file, or null.
export function projectExclusion(fullpath) {
    if (!fullpath) return null;
    for (const [base, rules] of rulesByRoot) {
        if (!fullpath.startsWith(base + "/")) continue;
        const relative = fullpath.slice(base.length + 1);
        for (const { rule, regex } of rules) if (regex.test(relative)) return rule;
    }
    return null;
}

// inotifywait ERE alternatives for one watched root; same trailing-slash convention as Files.exclusionPattern.
export function projectExclusionPatterns(root) {
    return (rulesByRoot.get(path.resolve(root)) || []).map((r) => r.ere);
}
