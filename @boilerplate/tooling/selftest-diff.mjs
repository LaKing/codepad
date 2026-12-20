// @DOC Deterministic source snapshot and diff against a trusted baseline (uncommitted files, symlinks, deployed copies, renames across modules, conservative uncertainty reporting).
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { codePointCompare, own, safePath, serializeReceipt, sha256File } from "./release-receipt.mjs";
import { applicationId, starterOf } from "./selftest-discovery.mjs";
import { isBoundedRoot, isDocOnly, isDotFile, isIgnored, isRuleFile, ownerOf, publicPath } from "./selftest-paths.mjs";

export const SNAPSHOT_SCHEMA = "selftest-snapshot/v1";
export const DIFF_SCHEMA = "selftest-diff/v1";

// Walks a project tree following directory symlinks (so symlinked @framework collections and deployed copies produce
// identical logical paths), recording content SHA-256 and normalized executable mode (0o755 vs 0o644). Every path is the
// public one; a warning has the error code only, because the message of the system quotes the path.
export function snapshotTree({ root, application = applicationId(root) }) {
    const resolvedRoot = fs.realpathSync(path.resolve(root));
    const files = {};
    const warnings = [];
    const seenDirs = new Set();

    function walk(dirPath, logicalPrefix) {
        let realDir;
        try {
            realDir = fs.realpathSync(dirPath);
        } catch (err) {
            warnings.push("unreadable directory " + (publicPath(logicalPrefix) || ".") + ": " + err.code);
            return;
        }
        const visitKey = realDir + "\0" + logicalPrefix;
        if (seenDirs.has(visitKey)) return;
        seenDirs.add(visitKey);

        let entries;
        try {
            entries = fs.readdirSync(dirPath, { withFileTypes: true }).sort((a, b) => codePointCompare(a.name, b.name));
        } catch (err) {
            warnings.push("cannot list " + (publicPath(logicalPrefix) || ".") + ": " + err.code);
            return;
        }
        for (const entry of entries) {
            const logical = logicalPrefix ? logicalPrefix + "/" + entry.name : entry.name;
            const segs = logical.split("/");
            if (isIgnored(segs) && !isRuleFile(segs)) continue;
            const full = path.join(dirPath, entry.name);
            let stat;
            try {
                stat = entry.isSymbolicLink() ? fs.statSync(full) : fs.lstatSync(full);
            } catch (err) {
                if (!isDotFile(segs)) warnings.push("broken symlink or unreadable entry " + publicPath(logical) + ": " + err.code);
                continue;
            }
            if (stat.isDirectory()) {
                walk(full, logical);
            } else if (stat.isFile() && (!isDotFile(segs) || isRuleFile(segs))) {
                try {
                    files[publicPath(logical)] = {
                        sha256: sha256File(full),
                        mode: (stat.mode & 0o111) !== 0 ? 0o755 : 0o644,
                    };
                } catch (err) {
                    warnings.push("unreadable file " + publicPath(logical) + ": " + err.code);
                }
            }
        }
    }

    walk(resolvedRoot, "");
    const orderedFiles = Object.fromEntries(
        Object.keys(files)
            .sort(codePointCompare)
            .map((k) => [k, files[k]]),
    );
    const tree = warnings.length ? { files: orderedFiles, warnings } : orderedFiles; // an unreadable entry is part of the state
    const digest = createHash("sha256").update(serializeReceipt(tree)).digest("hex");
    return {
        schema: SNAPSHOT_SCHEMA,
        application,
        digest,
        fileCount: Object.keys(orderedFiles).length,
        warnings: warnings.sort(codePointCompare),
        files: orderedFiles,
    };
}

const isConfig = (rel) => rel.startsWith("config/");

// The `content` of a snapshot is what module-content.mjs returned for that tree (selftest-candidate.mjs adds it).
const isNames = (list) => Array.isArray(list) && list.every((name) => typeof name === "string");
const isModule = (m) => typeof m?.code === "string" && typeof m.tests === "string" && isNames(m.dependencies) && isNames(m.testDependencies);
const isContent = (content) =>
    typeof content?.core === "string" && typeof content.modules === "object" && content.modules !== null && Object.values(content.modules).every(isModule);

// Accepts either a `selftest-snapshot/v1` object, a release receipt (`schema: 1`, `files: {...}`), or a JSON file path.
export function loadBaseline(source) {
    if (source === null || source === undefined) return { snapshot: null, uncertainty: { code: "absent-baseline", scope: "full", reason: "no baseline snapshot provided" } };
    let data = source;
    if (typeof source === "string") {
        if (!fs.existsSync(source)) {
            return { snapshot: null, uncertainty: { code: "absent-baseline", scope: "full", reason: "baseline file not found: " + source } };
        }
        try {
            data = JSON.parse(fs.readFileSync(source, "utf8"));
        } catch {
            return { snapshot: null, uncertainty: { code: "incompatible-baseline", scope: "full", reason: "the baseline file could not be read as JSON" } };
        }
    }
    if (!data || typeof data !== "object" || Array.isArray(data)) {
        return { snapshot: null, uncertainty: { code: "incompatible-baseline", scope: "full", reason: "baseline is not an object" } };
    }
    const validSchema = data.schema === SNAPSHOT_SCHEMA || data.schema === 1;
    if (!validSchema || !data.files || typeof data.files !== "object" || Array.isArray(data.files)) {
        return { snapshot: null, uncertainty: { code: "incompatible-baseline", scope: "full", reason: "unsupported baseline schema: " + String(data.schema) } };
    }
    if (data.content && !isContent(data.content))
        return { snapshot: null, uncertainty: { code: "incompatible-baseline", scope: "full", reason: "the module content of the baseline is invalid" } };
    const normalized = {};
    for (const [k, v] of Object.entries(data.files)) {
        if (!v || typeof v.sha256 !== "string" || !k || k.startsWith("/") || k.split("/").includes("..")) {
            return { snapshot: null, uncertainty: { code: "incompatible-baseline", scope: "full", reason: "the baseline has an invalid file entry" } };
        }
        const segs = safePath(k);
        if ((isIgnored(segs) || isDotFile(segs)) && !isRuleFile(segs)) continue;
        const mode = typeof v.mode === "number" ? ((v.mode & 0o111) !== 0 ? 0o755 : 0o644) : 0o644;
        normalized[publicPath(segs.join("/"))] = { sha256: v.sha256, mode };
    }
    const orderedFiles = Object.fromEntries(
        Object.keys(normalized)
            .sort(codePointCompare)
            .map((k) => [k, normalized[k]]),
    );
    const digest = typeof data.digest === "string" ? data.digest : createHash("sha256").update(serializeReceipt(orderedFiles)).digest("hex");
    return {
        snapshot: {
            schema: SNAPSHOT_SCHEMA,
            application: data.application ?? starterOf(data.rootFiles),
            digest,
            fileCount: Object.keys(orderedFiles).length,
            files: orderedFiles,
        },
        // Null for a release receipt: it holds no dependencies, so it cannot say which modules a change puts under check.
        content: data.content ?? null,
        // A snapshot lists config/ when the tree has it. A release receipt leaves the instance configuration out.
        configKnown: data.schema === SNAPSHOT_SCHEMA || Object.keys(orderedFiles).some(isConfig),
        uncertainty:
            data.warnings?.length > 0
                ? { code: "incompatible-baseline", scope: "full", reason: "the baseline snapshot is incomplete: " + data.warnings.length + " unread path(s)" }
                : null,
    };
}

// Computes a deterministic diff between `baseline` and `candidate`, pairing exact-digest moves/renames and
// preserving both old and new module ownership. Never treats a missing or incompatible baseline as an empty diff.
export function diffSnapshots({ baseline, candidate, loaded = loadBaseline(baseline) }) {
    const uncertainties = [];
    if (loaded.uncertainty) uncertainties.push(loaded.uncertainty);
    for (const w of candidate?.warnings ?? []) uncertainties.push({ code: "unmapped-change", scope: "full", reason: w });
    if (loaded.snapshot && loaded.snapshot.application && candidate?.application && loaded.snapshot.application !== candidate.application) {
        uncertainties.push({
            code: "incompatible-baseline",
            scope: "full",
            reason: "baseline application '" + loaded.snapshot.application + "' differs from candidate '" + candidate.application + "'",
        });
    }
    if (!loaded.snapshot) {
        return {
            schema: DIFF_SCHEMA,
            application: candidate?.application ?? null,
            baselineDigest: null,
            candidateDigest: candidate?.digest ?? null,
            conservativeScope: "full",
            uncertainties,
            changes: [],
            summary: { added: 0, deleted: 0, modified: 0, modeChanged: 0, renamed: 0, total: 0 },
        };
    }

    const before = loaded.snapshot.files;
    const after = candidate.files;
    // Unknown prior configuration proves no added file: the config files leave the comparison and the scope widens by name.
    // A candidate without config files widens too: they can be the ones that were removed.
    const configUnknown = !loaded.configKnown;
    if (configUnknown)
        uncertainties.push({ code: "unknown-prior-config", scope: "full", reason: "the baseline release receipt does not record config/: the prior configuration is unknown" });
    const allPaths = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((p) => !configUnknown || !isConfig(p)).sort(codePointCompare);

    const rawAdded = [];
    const rawDeleted = [];
    const changes = [];
    // One change record: a side the file does not have is null, so the old and the new owner both stay named.
    const record = (kind, oldPath, newPath) => {
        const [b, a] = [oldPath && own(before, oldPath), newPath && own(after, newPath)];
        changes.push({
            kind,
            path: newPath ?? oldPath,
            oldPath,
            oldOwner: oldPath && ownerOf(oldPath),
            newOwner: newPath && ownerOf(newPath),
            oldSha256: b && b.sha256,
            newSha256: a && a.sha256,
            oldMode: b && b.mode,
            newMode: a && a.mode,
        });
    };

    for (const p of allPaths) {
        const b = own(before, p);
        const a = own(after, p);
        if (b === undefined) rawAdded.push(p);
        else if (a === undefined) rawDeleted.push(p);
        else if (b.sha256 !== a.sha256) record("modified", p, p);
        else if (b.mode !== a.mode) record("mode-changed", p, p);
    }

    // Pair unique deleted+added files with identical SHA-256 as renames/moves, preserving oldOwner and newOwner.
    const deletedBySha = Map.groupBy(rawDeleted, (p) => before[p].sha256);
    for (const added of rawAdded) {
        const candidates = deletedBySha.get(after[added].sha256) ?? [];
        if (candidates.length === 1) record("renamed", candidates.pop(), added);
        else record("added", null, added);
    }
    for (const p of [...deletedBySha.values()].flat()) record("deleted", p, null);

    changes.sort((x, y) => codePointCompare(x.path + "\0" + (x.oldPath ?? ""), y.path + "\0" + (y.oldPath ?? "")));
    // A change that no module, core or config path owns has no bounded scope, unless it is documentation.
    for (const c of changes) {
        const unowned = [...new Set([c.oldPath, c.path])].filter((p) => p !== null && !isDocOnly(p) && !isBoundedRoot(p) && ["root", "collection"].includes(ownerOf(p).kind));
        for (const p of unowned) uncertainties.push({ code: "unmapped-change", scope: "full", reason: p + " (" + c.kind + ") belongs to no module" });
    }
    const count = (k) => changes.filter((c) => c.kind === k).length;
    const hasFullUncertainty = uncertainties.some((u) => u.scope === "full");

    return {
        schema: DIFF_SCHEMA,
        application: candidate.application,
        baselineDigest: loaded.snapshot.digest,
        candidateDigest: candidate.digest,
        conservativeScope: hasFullUncertainty ? "full" : changes.length === 0 ? "none" : "bounded",
        uncertainties,
        changes,
        summary: {
            added: count("added"),
            deleted: count("deleted"),
            modified: count("modified"),
            modeChanged: count("mode-changed"),
            renamed: count("renamed"),
            total: changes.length,
        },
    };
}

export const serializeDiff = (diff) => serializeReceipt(diff);
