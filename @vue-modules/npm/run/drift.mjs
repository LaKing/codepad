// @DOC Dependency drift watch for one module: records its Vue-build package versions in the
// module's dependency-changelog.md (tracked, newest-first) and, when the installed version
// changed since the last record or npm carries a newer release than what is installed,
// fetches the publisher's release notes for the version span and appends them. Best-effort
// by design: every network failure degrades to a yellow ntc and a notes-unavailable line —
// the build must never fail or redden the log because a registry poll misbehaved.
import https from "node:https";
import path from "node:path";
import { promises as fs } from "node:fs";

const HEADER_MARKER = "<!-- @generated dependency-drift";
const NOTE_RELEASES_MAX = 5;
const NOTE_BODY_MAX = 1500;

// Quiet GET helper: resolves parsed JSON or null — never throws, never logs red
// (a best-effort registry poll must not fail the verify.sh log scan on a flaky network).
function getJson(url, timeout = 8000) {
    return new Promise((resolve) => {
        const req = https.get(
            url,
            { headers: { "User-Agent": "boilerplate-dependency-drift", Accept: "application/json" }, timeout },
            (res) => {
                if (res.statusCode < 200 || res.statusCode > 299) {
                    res.resume();
                    return resolve(null);
                }
                const body = [];
                res.on("data", (chunk) => body.push(chunk));
                res.on("end", () => {
                    try {
                        resolve(JSON.parse(Buffer.concat(body).toString()));
                    } catch {
                        resolve(null);
                    }
                });
            },
        );
        req.on("error", () => resolve(null));
        req.on("timeout", () => {
            req.destroy();
            resolve(null);
        });
    });
}

function githubRepo(packageJson) {
    const repository = packageJson?.repository;
    const url = typeof repository === "string" ? repository : repository?.url || "";
    const match = url.match(/github\.com[/:]([^/]+)\/([^/.]+)/);
    return match ? { owner: match[1], repo: match[2] } : null;
}

function tagVersion(tag) {
    // "v4.1.1" or "package@4.1.1" → "4.1.1"
    const match = String(tag).match(/(?:^v|@)?(\d+\.\d+\.\d+(?:-[\w.]+)?)$/);
    return match ? match[1] : null;
}

export default async function ({ module, packages, directory, moduleDir }) {
    const packageName = this.fun.packageName;
    const semverCompare = this.fun.semverCompare;
    const parseChangelog = this.fun.parseDependencyChangelog;

    const changelogFile = path.join(moduleDir, "dependency-changelog.md");
    const existing = await fs.readFile(changelogFile, "utf8").catch(() => null);
    const recorded = parseChangelog(existing);

    // Collect the publisher's release notes for the (from, to] version span — best effort.
    const releaseNotes = async (name, from, to) => {
        const installedPackageJson = await fs
            .readFile(path.join(directory, "node_modules", name, "package.json"), "utf8")
            .then(JSON.parse)
            .catch(() => null);
        const repo = githubRepo(installedPackageJson) || githubRepo(await getJson(`https://registry.npmjs.org/${name}/latest`));
        if (!repo) return `Publisher notes unavailable — no GitHub repository resolved for ${name}.`;

        const compareUrl = `https://github.com/${repo.owner}/${repo.repo}/compare/v${from}...v${to}`;
        const releases = await getJson(`https://api.github.com/repos/${repo.owner}/${repo.repo}/releases?per_page=30`);
        if (!Array.isArray(releases)) return `Publisher notes unavailable (release fetch failed) — diff: ${compareUrl}`;

        const lines = [];
        for (const release of releases) {
            const version = tagVersion(release.tag_name);
            if (!version) continue;
            if (semverCompare(version, from) <= 0 || semverCompare(version, to) > 0) continue;
            const body = String(release.body || "").trim();
            lines.push(`#### ${release.tag_name} (${String(release.published_at || "").slice(0, 10)})`);
            lines.push(body.length > NOTE_BODY_MAX ? body.slice(0, NOTE_BODY_MAX) + "\n… (truncated, see release page)" : body || "(no release body)");
            lines.push("");
            if (lines.length / 3 >= NOTE_RELEASES_MAX) break;
        }
        if (lines.length === 0) return `No matching GitHub releases found for the span — diff: ${compareUrl}`;
        return lines.join("\n") + `\nFull diff: ${compareUrl}`;
    };

    const records = [];
    const notes = [];
    const drifts = [];

    for (const declaration of packages) {
        const name = packageName(declaration);
        if (!name) continue;

        const installedPackageJson = await fs
            .readFile(path.join(directory, "node_modules", name, "package.json"), "utf8")
            .then(JSON.parse)
            .catch(() => null);
        const installed = installedPackageJson?.version;
        if (!installed) {
            this.ntc(`dependency-drift: ${name} is declared by ${module} but not installed in ${directory}`);
            continue;
        }

        const known = recorded.installed[name];

        if (!known) {
            records.push(`- \`${name}\` ${installed} (baseline)`);
        } else if (known !== installed) {
            records.push(`- \`${name}\` ${known} → ${installed}`);
            notes.push(`### ${name} ${known} → ${installed}\n\n` + (await releaseNotes(name, known, installed)));
            drifts.push({ name, from: known, to: installed, kind: "upgraded" });
            this.notice(
                `¤¤&en Dependency upgraded: ${name} ${known} → ${installed} (declared by ${module}) — publisher notes recorded in ${path.relative(ß.CWD, changelogFile)} ¤¤&hu Függőség frissült: ${name} ${known} → ${installed} (${module} modul) — a kiadói változásnapló rögzítve: ${path.relative(ß.CWD, changelogFile)} ¤¤`,
            );
        }

        // Forward watch: is npm ahead of what we run? Report each newer release once.
        const latest = (await getJson(`https://registry.npmjs.org/${name}/latest`))?.version;
        if (latest && semverCompare(latest, installed) > 0 && latest !== recorded.available[name]) {
            records.push(`- \`${name}\` ${installed} installed, ${latest} available on npm`);
            notes.push(`### ${name} — ${latest} available (running ${installed})\n\n` + (await releaseNotes(name, installed, latest)));
            drifts.push({ name, from: installed, to: latest, kind: "available" });
            this.notice(
                `¤¤&en Dependency ahead on npm: ${name} ${latest} published (running ${installed}, declared by ${module}) — the next clean rebuild will pick it up; notes recorded in ${path.relative(ß.CWD, changelogFile)} ¤¤&hu Új kiadás az npm-en: ${name} ${latest} (telepítve: ${installed}, ${module} modul) — a következő tiszta build ezt fogja telepíteni; a változásnapló rögzítve: ${path.relative(ß.CWD, changelogFile)} ¤¤`,
            );
        }
    }

    if (records.length === 0) return { module, drifts };

    const stamp = `## ${ß.date(new Date())} ${ß.time(new Date())}`;
    const entry = [stamp, "", ...records, "", ...(notes.length ? [...notes, ""] : [])].join("\n");

    const header = `# Dependency changelog — ${module}\n\n${HEADER_MARKER} — maintained by the Vue build pipeline (ß.run.npm.drift), newest entry first. Records the module's installed frontend package versions; on drift the publisher's release notes are appended so upgrades are reviewed, not discovered. -->\n`;
    // Keep prior entries below the new one; a file we don't recognize is preserved verbatim.
    let body = "";
    if (existing && existing.includes(HEADER_MARKER)) {
        const firstEntry = existing.indexOf("\n## ");
        body = firstEntry === -1 ? "" : existing.slice(firstEntry + 1);
    } else if (existing) {
        body = existing;
    }
    // Publisher release notes (fetched from the GitHub API) are pasted verbatim and carry
    // CRLF line endings plus trailing whitespace (markdown hard-breaks, editor cruft), which
    // trips `git diff --check` on every drift commit. Normalize CRLF→LF and strip per-line
    // trailing whitespace before writing so the tracked file stays whitespace-clean; collapse
    // 3+ blank lines as before.
    const content = `${header}\n${entry}\n${body}`
        .replace(/\r\n?/g, "\n")
        .replace(/[ \t]+$/gm, "")
        .replace(/\n{3,}/g, "\n\n");
    await fs.writeFile(changelogFile, content, "utf8");

    return { module, drifts };
}
