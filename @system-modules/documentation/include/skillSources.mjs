// @DOC Collects the skill sources of every module's skills/ directory and validates each one's name and SKILL.md frontmatter.
import { promises as fs } from "node:fs";
import path from "node:path";

const NAME_RE = /^[a-z0-9][a-z0-9-]*$/;

function parseFrontmatter(text) {
    if (!text.startsWith("---")) return null;
    const end = text.indexOf("\n---", 3);
    if (end === -1) return null;
    const fields = {};
    for (const line of text.slice(3, end).split("\n")) {
        const m = line.match(/^([\w-]+):\s*(.*)$/);
        if (m) fields[m[1]] = m[2].trim();
    }
    return fields;
}

export async function collectSources({ cwd, modules }) {
    const errors = [];
    const sources = new Map();

    // Collect skill sources from every module, in sorted order so name collisions resolve deterministically.
    for (const context of [...modules].sort((a, b) => a.module.localeCompare(b.module))) {
        const module = context.module;
        // The directory this wires, for @boilerplate/tooling/check-module-dirs.mjs:
        // @module-directory skills
        const skillsDir = path.join(context.repository, context.collection, module, "skills");
        let dirents;
        try {
            dirents = await fs.readdir(skillsDir, { withFileTypes: true });
        } catch {
            continue;
        }
        for (const d of dirents.sort((a, b) => a.name.localeCompare(b.name))) {
            if (!d.isDirectory()) continue;
            const dir = path.join(skillsDir, d.name);
            const sourceRel = path.relative(cwd, dir);
            if (!NAME_RE.test(d.name)) {
                errors.push(`invalid skill name "${d.name}" (${sourceRel}) — use lowercase letters, digits, hyphens`);
                continue;
            }
            let skillmd;
            try {
                skillmd = await fs.readFile(path.join(dir, "SKILL.md"), "utf8");
            } catch {
                errors.push(`${sourceRel} has no SKILL.md`);
                continue;
            }
            const fm = parseFrontmatter(skillmd);
            if (!fm || !fm.name || !fm.description) {
                errors.push(`${sourceRel}/SKILL.md needs frontmatter with name and description`);
                continue;
            }
            if (fm.name !== d.name) {
                errors.push(`${sourceRel}/SKILL.md frontmatter name "${fm.name}" must match its directory name "${d.name}"`);
                continue;
            }
            if (sources.has(d.name)) {
                errors.push(`skill name collision "${d.name}": ${sources.get(d.name).sourceRel} wins, ${sourceRel} ignored`);
                continue;
            }
            sources.set(d.name, { dir, sourceRel, skillmd });
        }
    }

    return { sources, errors };
}
