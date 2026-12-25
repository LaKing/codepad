// @DOC Module-owned dependency lifecycle (audit 479/602). Each backend module keeps its own package.json, package-lock.json and node_modules; the frontend build has one composed manifest per project (application-owned when `<project>/frontend/package.json` exists — initialized explicitly with `capture frontend --application` — framework-owned otherwise; a symlinked and a copied layout of the same modules select the same manifest). Verbs: `list`, `capture` (lock today's installed tree), `install` (npm ci from the lock, never while the owning application runs), `verify` (boot-time: prepared tree matches the lock and the Node major — no registry access), `consistency` (declarations ↔ manifest ↔ lock only, no installed tree — the pre-publish and candidate check), `update` (the ONLY re-resolution: bare declarations → latest, explicit versions/ranges kept verbatim). Lockfiles record validated updates; boot never resolves.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFile as execFileCallback, spawn as spawnAsync, spawnSync } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { inventory } from "./check-module-names.mjs";

const execFile = promisify(execFileCallback);
export const STAMP = ".boilerplate-install.json";
export const FRAMEWORK_FRONTEND = "@vue-modules/vite/frontend";
export const APPLICATION_FRONTEND = "frontend";

// ---------------------------------------------------------------- paths ----
export function projectRoot(candidate = process.cwd()) {
    const root = fs.realpathSync(candidate);
    if (!fs.statSync(path.join(root, "@boilerplate", "version"), { throwIfNoEntry: false })?.isFile()) throw new Error("Not a Boilerplate project: " + root);
    return root;
}
export function pinnedMajor(root) {
    const file = path.join(root, "@boilerplate", "node-version");
    const value = fs.readFileSync(file, "utf8").trim();
    if (!/^\d+$/.test(value)) throw new Error("Invalid Node major in " + file + ": " + JSON.stringify(value));
    return Number(value);
}
export function runningMajor() { return Number(process.versions.node.split(".")[0]); }

// The project that OWNS a directory: nearest ancestor carrying @boilerplate/version,
// resolved through symlinks. A module reached through an application's collection
// link is owned by the framework checkout, which other applications share.
export function owningProject(directory) {
    let current = fs.realpathSync(directory);
    while (current !== path.dirname(current)) {
        if (fs.statSync(path.join(current, "@boilerplate", "version"), { throwIfNoEntry: false })?.isFile()) return current;
        current = path.dirname(current);
    }
    return null;
}
export function applicationRunning(root) {
    const lock = path.join(root, "runtime", "processes", "application.lock");
    if (!fs.existsSync(lock)) return false;
    const probe = spawnSync("flock", ["-n", lock, "true"]);
    return probe.status !== 0;
}

// --------------------------------------------------------- declarations ----
// `npm install [flags] spec...` lines from npm.sh / vue.sh. Flags travel with
// the line; specs keep their written form.
export function declarations(file) {
    const out = [];
    const content = fs.readFileSync(file, "utf8");
    for (const raw of content.split("\n")) {
        const line = raw.trim();
        const match = /^npm\s+(?:install|i|add)\s+(.*)$/.exec(line);
        if (!match) continue;
        const flags = [];
        const specs = [];
        for (const token of match[1].split(/\s+/).filter(Boolean)) (token.startsWith("-") ? flags : specs).push(token);
        for (const spec of specs) out.push({ spec, flags });
    }
    return out;
}
// null for specs whose package name only npm can tell (tarball URL, git, file:, paths).
export function packageName(spec) {
    if (/^(https?:|git\+|git:|github:|file:|\.{0,2}\/)/.test(spec)) return null;
    const at = spec.startsWith("@") ? spec.indexOf("@", 1) : spec.indexOf("@");
    return at === -1 ? spec : spec.slice(0, at);
}
// A declared spec's manifest entry. Bare names: present under any captured
// version. Explicit specs: the manifest must carry the declared range/version/
// tag AS WRITTEN (`foo@2` no longer matches a manifest still on `^1.4.0`).
// Nameless specs (tarball/git/file): matched by value.
export function manifestEntryFor(spec, dependencies) {
    const name = packageName(spec);
    if (name) {
        if (!(name in dependencies)) return null;
        if (name === spec) return name;
        return dependencies[name] === spec.slice(name.length + 1) ? name : null;
    }
    return Object.keys(dependencies).find((key) => dependencies[key] === spec) || null;
}
// `# import-smoke: subpath-only <name>` lines: reviewed exemptions for packages
// whose published root entry is broken while every subpath the module imports works.
export function smokeExemptions(file) {
    const out = new Set();
    for (const line of fs.readFileSync(file, "utf8").split("\n")) {
        const match = /^#\s*import-smoke:\s*subpath-only\s+(\S+)/.exec(line.trim());
        if (match) out.add(match[1]);
    }
    return out;
}
export function updateSpec(spec) { return packageName(spec) === spec ? spec + "@latest" : spec; }

// ---------------------------------------------------------------- roots ----
// Modules come from the boot's own collection contract (check-module-names.mjs
// inventory: top-level `*-general`/`*-loaders`/`*-modules` directories, links
// resolved, every thread scope), so generated trees such as runtime/vue — which
// carries a composed vue.sh — are never mistaken for modules. An uninventoriable
// collection is an error here, as it is at boot.
function modules(root) {
    const { entries, failures } = inventory([root]);
    if (failures.length) throw new Error("module inventory failed: " + failures.join("; "));
    return entries.map((e) => ({ name: e.collection + "/" + e.module, directory: path.join(root, e.collection, e.module) })).sort((a, b) => a.name.localeCompare(b.name));
}
export function backendRoots(root) {
    const roots = [];
    for (const { name, directory } of modules(root)) {
        if (fs.existsSync(path.join(directory, "npm.sh"))) roots.push({ kind: "module", name, directory, declarationFile: path.join(directory, "npm.sh") });
    }
    return roots;
}
// A project physically containing @boilerplate: the framework checkout itself,
// or a flattened deployment of an application. Neither is where application
// frontend ownership is initialized.
export function containsFramework(root) {
    // Resolve the link FIRST: path.join would normalise "@boilerplate/.." away.
    return fs.realpathSync(root) === path.dirname(fs.realpathSync(path.join(root, "@boilerplate")));
}
// Frontend: every vue.sh of the project's modules. The manifest belongs to the
// application's COMPOSITION of modules, never to where their files live:
// an existing `<project>/frontend/package.json` (present, even if invalid —
// that must fail loudly, not fall back) selects the application manifest;
// otherwise the framework's own `@vue-modules/vite/frontend`, whose reuse is
// valid only while it matches this project's declarations exactly (strict
// consistency). `{ application: true }` selects `<project>/frontend/` before it
// exists — the explicit initialization used by `capture frontend --application`
// in the application's source project.
export function frontendRoot(root, { application = false } = {}) {
    const files = [];
    for (const { name, directory } of modules(root)) {
        const file = path.join(directory, "vue.sh");
        if (fs.existsSync(file)) files.push({ module: name, file });
    }
    if (files.length === 0) return null;
    const applicationManifest = path.join(root, APPLICATION_FRONTEND, "package.json");
    const applicationOwned = application || fs.lstatSync(applicationManifest, { throwIfNoEntry: false }) !== undefined;
    if (application && !fs.existsSync(applicationManifest) && containsFramework(root)) throw new Error("Refusing to initialize " + path.join(root, APPLICATION_FRONTEND) + ": this tree physically contains @boilerplate (the framework checkout, or a flattened deployment). Initialize application frontend ownership in the application's source project, commit frontend/package.json and frontend/package-lock.json, and deploy them");
    const frameworkVite = path.join(root, "@vue-modules", "vite");
    const frameworkOwner = fs.existsSync(frameworkVite) ? owningProject(frameworkVite) : root;
    const directory = applicationOwned ? path.join(root, APPLICATION_FRONTEND) : path.join(frameworkOwner, FRAMEWORK_FRONTEND);
    return { kind: "frontend", name: applicationOwned ? "frontend (application-owned)" : "frontend (framework-owned)", directory, files, applicationOwned, buildDirectory: path.join(root, "runtime", "vue") };
}

// ----------------------------------------------------------------- npm ----
function npmEnv() {
    return { ...process.env, PATH: path.dirname(process.execPath) + path.delimiter + (process.env.PATH || ""), npm_config_update_notifier: "false" };
}
async function npm(args, cwd) {
    try {
        const { stdout, stderr } = await execFile("npm", args, { cwd, env: npmEnv(), maxBuffer: 64 * 1024 * 1024 });
        return { ok: true, stdout, stderr };
    } catch (error) {
        return { ok: false, stdout: error.stdout || "", stderr: error.stderr || String(error.message) };
    }
}
// Import one package's root entry from `cwd` in a fresh Node: null when it
// loads or has no root entry, else the first line of the failure. `exempt`
// accepts a declared root entry file that is missing (a reviewed subpath-only
// package).
export function rootImportProblem(cwd, name, exempt = false) {
    const probe = spawnSync(process.execPath, ["--input-type=module", "-e", `const n = process.argv[1]; const exempt = process.argv[2] === "exempt"; let url; try { url = import.meta.resolve(n); } catch (e) { if (/ERR_PACKAGE_PATH_NOT_EXPORTED|ERR_UNSUPPORTED_DIR_IMPORT/.test(String(e.code))) { console.log("subpath-only or no root entry"); process.exit(0); } if (String(e.code) === "ERR_MODULE_NOT_FOUND") { const { readFileSync } = await import("node:fs"); let manifest = {}; try { manifest = JSON.parse(readFileSync("node_modules/" + n + "/package.json", "utf8")); } catch {} const declared = manifest.main || manifest.module || (manifest.exports && (typeof manifest.exports === "string" || manifest.exports["."] !== undefined)); if (!declared) { console.log("no root entry"); process.exit(0); } if (exempt) { console.log("declared entry missing — exempted (subpath-only)"); process.exit(0); } console.error("declared root entry is missing: " + JSON.stringify(manifest.main || manifest.module || manifest.exports["."])); process.exit(1); } console.error(String(e.code) + " " + e.message); process.exit(1); } if (!/[.](m?js|cjs|node)$/.test(url)) { console.log("non-js entry"); process.exit(0); } const { fileURLToPath } = await import("node:url"); const { existsSync } = await import("node:fs"); if (!existsSync(fileURLToPath(url))) { if (exempt) { console.log("declared entry missing — exempted (subpath-only)"); process.exit(0); } console.error("declared root entry is missing: " + fileURLToPath(url)); process.exit(1); } try { await import(url); } catch (e) { console.error(String(e.code || "") + " " + String(e.message).slice(0, 160)); process.exit(1); }`, name, exempt ? "exempt" : "strict"], { cwd, env: npmEnv(), timeout: 60000 });
    return probe.status === 0 ? null : String(probe.stderr).trim().split("\n")[0] || "import probe exited " + (probe.status ?? probe.signal);
}

export function sha256(file) { return createHash("sha256").update(fs.readFileSync(file)).digest("hex"); }
function readJson(file, fallback) { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; } }
function writeJson(file, value) { fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n"); }
function installedVersion(directory, name) { return readJson(path.join(directory, "node_modules", name, "package.json"), null)?.version || null; }
function npmVersion() {
    const result = spawnSync("npm", ["--version"], { env: npmEnv(), encoding: "utf8" });
    return result.status === 0 ? result.stdout.trim() : "";
}
function installInputs(directory) {
    const review = path.join(directory, INSTALL_SCRIPTS);
    return { "package.json": sha256(path.join(directory, "package.json")), [INSTALL_SCRIPTS]: fs.existsSync(review) ? sha256(review) : null };
}
function stampFor(lockFile, source) {
    const inputs = source === "install" ? installInputs(path.dirname(lockFile)) : undefined;
    const host = process.platform === "darwin" ? { platform: process.platform, arch: process.arch } : {};
    return { ...host, lockSha256: sha256(lockFile), inputs, node: process.version, nodeMajor: runningMajor(), npm: npmVersion(), installedAt: new Date().toISOString(), lockFile, source };
}
function writeStamp(directory, lockFile, source) { fs.mkdirSync(path.join(directory, "node_modules"), { recursive: true }); writeJson(path.join(directory, "node_modules", STAMP), stampFor(lockFile, source)); }

// Package lifecycle scripts run only by review (audit 606). npm runs none at
// install (`npm ci --ignore-scripts`); each module's install-scripts.json names
// every lock entry that carries one as "<name>@<version>": { "run", "reason" },
// and exactly the `run: true` ones are rebuilt afterwards. A `run: true` review
// also names `use`: one statement that exercises the native part the script
// provides or selects, run against the loaded package as `m`. An unreviewed entry,
// or a reviewed one the lock no longer has, refuses install and consistency, so
// a lock update that brings a new or changed script needs a review first.
export const INSTALL_SCRIPTS = "install-scripts.json";
export function installScriptPlan(lock, reviewed) {
    const problems = [];
    const rebuild = [];
    const seen = new Set();
    for (const [key, entry] of Object.entries(lock.packages || {})) {
        if (!key.startsWith("node_modules/") || !entry.hasInstallScript) continue;
        const name = key.slice(key.lastIndexOf("node_modules/") + "node_modules/".length);
        const id = name + "@" + entry.version;
        seen.add(id);
        const review = reviewed[id];
        if (!review || typeof review.run !== "boolean" || typeof review.reason !== "string" || !review.reason.trim()) problems.push("install script of " + id + " (" + key + ") is not reviewed in " + INSTALL_SCRIPTS);
        else if (review.run && (typeof review.use !== "string" || !review.use.trim())) problems.push(INSTALL_SCRIPTS + " runs the install script of " + id + " but names no `use` check for what it provides");
        else if (review.run && !entry.dev) rebuild.push({ id, name, key, use: review.use });
    }
    for (const id of Object.keys(reviewed)) if (!seen.has(id)) problems.push(INSTALL_SCRIPTS + " reviews " + id + ", which the lock no longer has");
    return { problems, rebuild };
}
function installScriptPlanFor(target) {
    const file = path.join(target.directory, INSTALL_SCRIPTS);
    const reviewed = fs.existsSync(file) ? readJson(file, null) : {};
    if (!reviewed || typeof reviewed !== "object" || Array.isArray(reviewed)) return { problems: [file + " is not a JSON object"], rebuild: [] };
    return installScriptPlan(readJson(path.join(target.directory, "package-lock.json"), {}), reviewed);
}
// Load `name` from `cwd` in a fresh Node and run the reviewed `use` statement
// against it (`m`: the default export when there is one, else the namespace).
// null when both succeed, else the first line of the failure.
export function reviewedUseProblem(cwd, name, use) {
    const probe = spawnSync(process.execPath, ["--input-type=module", "-e", "const n = process.argv[1]; const loaded = await import(import.meta.resolve(n)); const AsyncFunction = (async () => {}).constructor; await new AsyncFunction(\"m\", process.argv[2])(loaded.default ?? loaded);", name, use], { cwd, env: npmEnv(), timeout: 60000 });
    if (probe.status === 0) return null;
    const lines = String(probe.stderr).trim().split("\n");
    return lines.find((line) => /Error\b/.test(line)) || lines[0] || "use check exited " + (probe.status ?? probe.signal);
}
// Rebuild the reviewed scripts in an installed tree, then run each entry's `use`
// check. A passing check proves the installed native part works (esbuild's
// platform binary, zeromq's addon), not that the script itself ran — zeromq,
// for example, loads its shipped prebuild without it.
async function runReviewedScripts(plan, cwd) {
    if (!plan.rebuild.length) return null;
    const rebuilt = await npm(["rebuild", ...plan.rebuild.map((entry) => entry.id), "--no-audit", "--fund=false"], cwd);
    if (!rebuilt.ok) return "npm rebuild of reviewed install scripts failed: " + rebuilt.stderr.trim().split("\n").slice(-4).join(" | ");
    return reviewedUseFailures(plan, cwd);
}
function reviewedUseFailures(plan, cwd) {
    const failures = [];
    for (const entry of plan.rebuild) {
        const owner = path.join(cwd, entry.key.slice(0, entry.key.lastIndexOf("node_modules/")));
        if (!fs.existsSync(path.join(cwd, entry.key, "package.json"))) continue;
        const problem = reviewedUseProblem(owner, entry.name, entry.use);
        if (problem) failures.push(entry.id + ": " + problem);
    }
    return failures.length ? "package with a reviewed install script does not work: " + failures.join("; ") : null;
}

// Lock entries that must be present on THIS platform (dev entries never are;
// optional platform packages only when os/cpu match; link entries carry no version).
export function applicableEntries(lock) {
    const entries = [];
    for (const [key, entry] of Object.entries(lock.packages || {})) {
        if (!key.startsWith("node_modules/") || entry.dev) continue;
        if (entry.optional) {
            if (entry.os && !entry.os.includes(process.platform)) continue;
            if (entry.cpu && !entry.cpu.includes(process.arch)) continue;
        }
        entries.push({ key, name: key.slice(key.lastIndexOf("node_modules/") + "node_modules/".length), version: entry.version, optional: !!entry.optional, link: !!entry.link });
    }
    return entries;
}
// Installed inventory against the lock: every applicable non-optional entry
// present with the locked version; optional entries may be absent but never
// mismatched. Returns the list of problems.
export function inventoryProblems(lock, tree) {
    const problems = [];
    for (const entry of applicableEntries(lock)) {
        if (entry.link) continue;
        const installed = readJson(path.join(tree, entry.key, "package.json"), null)?.version || null;
        if (!installed) { if (!entry.optional) problems.push(entry.key + " missing (locked " + entry.version + ")"); continue; }
        if (installed !== entry.version) problems.push(entry.key + " installed " + installed + ", locked " + entry.version);
    }
    return problems;
}
// Manifest ↔ declarations ↔ lock consistency, independent of any stamp.
export function consistencyProblems(target) {
    const problems = [];
    const manifestFile = path.join(target.directory, "package.json");
    const lockFile = path.join(target.directory, "package-lock.json");
    const manifest = readJson(manifestFile, null);
    const lock = readJson(lockFile, null);
    if (!manifest) return [manifestFile + (fs.existsSync(manifestFile) ? " is not valid JSON" : " is missing")];
    if (!lock) return [lockFile + (fs.existsSync(lockFile) ? " is not valid JSON" : " is missing") + (target.applicationOwned ? " (commit it together with package.json)" : "")];
    const specs = target.kind === "frontend" ? target.files.flatMap((f) => declarations(f.file)) : declarations(target.declarationFile);
    const dependencies = manifest.dependencies || {};
    const matched = new Set();
    for (const { spec } of specs) {
        const key = manifestEntryFor(spec, dependencies);
        if (key) matched.add(key); else problems.push("declared but not in package.json: " + spec);
    }
    for (const name of Object.keys(dependencies)) if (!matched.has(name)) problems.push("in package.json but not declared in npm.sh/vue.sh: " + name);
    const rootDeps = lock.packages?.[""]?.dependencies || {};
    for (const [name, range] of Object.entries(manifest.dependencies || {})) if (rootDeps[name] !== range) problems.push("lock root dependency " + name + " is " + JSON.stringify(rootDeps[name]) + ", package.json says " + JSON.stringify(range));
    for (const name of Object.keys(rootDeps)) if (!(name in (manifest.dependencies || {}))) problems.push("lock root has undeclared dependency " + name);
    // The framework manifest composes the FRAMEWORK's modules; a project whose
    // module set differs needs its own.
    if (problems.length && target.kind === "frontend" && !target.applicationOwned) problems.unshift("the framework frontend manifest does not match this project's vue.sh declarations — an application composing a different module set initializes its own with: bash @boilerplate/tooling/dependencies.sh capture frontend --application");
    return problems;
}

// Dependency lease files: every launcher holds its own project's and its
// framework's `runtime/processes/dependencies.lock` SHARED while it runs
// (@boilerplate/starter.sh); a mutation holds the owner's EXCLUSIVELY. No
// consumer discovery is needed: whoever runs, holds.
export function dependencyLockFile(project) { return path.join(fs.realpathSync(project), "runtime", "processes", "dependencies.lock"); }
export function frameworkRootOf(project) { return path.dirname(fs.realpathSync(path.join(project, "@boilerplate"))); }

// Hold a flock (exclusive by default, or shared) from a child that dies with
// us; null when the request cannot be granted right now.
function acquireLease(file, { shared = false } = {}) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    return new Promise((resolve) => {
        const child = spawnAsync("bash", ["-c", 'exec 8> "$1"; flock -n ' + (shared ? "-s " : "") + '8 || exit 3; echo held; read -r _', "_", file], { stdio: ["pipe", "pipe", "ignore"] });
        let settled = false;
        child.stdout.once("data", () => { if (!settled) { settled = true; resolve({ file, release: () => new Promise((done) => { child.once("exit", done); child.stdin.end(); }) }); } });
        child.once("exit", () => { if (!settled) { settled = true; resolve(null); } });
    });
}

// Mutation lease: the owner's dependencies.lock held EXCLUSIVELY for the whole
// replacement. A running launcher of the owner or of ANY application linking it
// holds that file shared, so the exclusive request fails and nothing is
// touched. The owner's application.lock is checked too, for launchers started
// before the shared lease existed. Writes from an application into
// framework-owned trees are refused: those trees are prepared from the
// framework checkout.
export async function withMutationLease(root, directory, operation) {
    const real = fs.realpathSync(root);
    const owner = owningProject(directory);
    if (!owner) throw new Error("Refusing: " + directory + " is not inside a Boilerplate project");
    if (owner !== real) throw new Error("Refusing: " + directory + " is owned by " + owner + " and shared through a collection link — prepare it from that checkout (bash @boilerplate/tooling/dependencies.sh … in " + owner + "); running applications linking it hold its dependency lease and block the replacement");
    if (applicationRunning(owner)) throw new Error("Refusing: the application in " + owner + " is running — stop it before replacing dependencies");
    const lease = await acquireLease(dependencyLockFile(owner));
    if (!lease) throw new Error("Refusing: the dependency lease of " + owner + " is held — an application linking this checkout is running, or another preparation is in progress");
    try {
        return await operation();
    } finally {
        await lease.release();
    }
}

// ------------------------------------------------------------- verbs ----
export function list(root, options = {}) {
    const frontend = frontendRoot(root, options);
    return { backend: backendRoots(root), frontend };
}

// package.json for a module from its declarations and the installed tree.
function manifestFor(target, root) {
    const existing = readJson(path.join(target.directory, "package.json"), {});
    const previous = existing.dependencies || {};
    const dependencies = {};
    const specs = target.kind === "frontend" ? target.files.flatMap((f) => declarations(f.file)) : declarations(target.declarationFile);
    const missing = [];
    for (const { spec } of specs) {
        const name = packageName(spec);
        if (!name) {
            // tarball/git/file spec: npm names it; keep the entry it recorded, else `update` must resolve it
            const key = manifestEntryFor(spec, previous);
            if (key) dependencies[key] = previous[key]; else missing.push(spec);
            continue;
        }
        if (name !== spec) { dependencies[name] = spec.slice(name.length + 1); continue; } // explicit version/range/tag kept as written
        if (dependencies[name]) continue;
        const installed = installedVersion(target.kind === "frontend" ? target.buildDirectory : target.directory, name);
        if (installed) dependencies[name] = installed; else if (previous[name]) dependencies[name] = previous[name]; else missing.push(name);
    }
    // Declarations are the source of truth: entries a previous manifest carried
    // without a declaration are dropped and reported — declare them or lose them.
    const dropped = Object.keys(previous).filter((name) => !(name in dependencies));
    const major = pinnedMajor(root);
    const { dependencies: _previous, devDependencies: _dev, ...rest } = existing;
    return { manifest: { name: existing.name || ("boilerplate-" + target.name.replace(/[^a-z0-9-]+/gi, "-").toLowerCase()), private: true, ...rest, engines: { ...(existing.engines || {}), node: ">=" + major + " <" + (major + 1) }, dependencies }, missing, dropped };
}

// capture: record the tree that works today. The lock is derived from the
// installed node_modules (npm's hidden lockfile) with exact versions for bare
// declarations; nothing is installed or upgraded.
export async function capture(root, target) {
    const { manifest, missing, dropped } = manifestFor(target, root);
    if (missing.length > 0) return { ok: false, target: target.name, reason: "not installed here, cannot capture without resolving: " + missing.join(", ") + " (run `update` for this module instead)" };
    const droppedNote = dropped.length ? "dropped undeclared manifest entries: " + dropped.join(", ") + " (declare them in npm.sh/vue.sh if the code needs them)" : null;
    fs.mkdirSync(target.directory, { recursive: true });
    writeJson(path.join(target.directory, "package.json"), manifest);
    const prepared = target.kind === "frontend" ? target.buildDirectory : target.directory;
    const lockFile = path.join(target.directory, "package-lock.json");
    // A lock derived next to a SYMLINKED node_modules records link-relative
    // paths and loses optional flags (seen with runtime/vue -> legacy var/vue).
    // Backend roots refuse that shape; the frontend lock is always resolved in a
    // clean scratch directory from the manifest (top-level versions are exact,
    // so the resolution is the recorded tree's versions with correct metadata).
    const linked = fs.lstatSync(path.join(prepared, "node_modules"), { throwIfNoEntry: false })?.isSymbolicLink();
    if (linked) return { ok: false, target: target.name, reason: prepared + "/node_modules is a symlink; capture needs a real tree" };
    // Tree-derived first: it records the TESTED transitive versions. A relocated
    // tree's hidden lockfile carries escaping paths or unflagged platform
    // packages; such a lock is discarded and the frontend is resolved in a clean
    // scratch directory instead — a NEW combination, stamped as such.
    const badShape = (lock) => Object.entries(lock.packages || {}).some(([key, entry]) => key.startsWith("..") || path.isAbsolute(key) || ((entry.cpu || entry.os) && !entry.optional && !(entry.cpu || []).includes(process.arch)));
    let source = "capture-tree";
    if (target.kind === "frontend") {
        fs.copyFileSync(path.join(target.directory, "package.json"), path.join(prepared, "package.json"));
        fs.rmSync(path.join(prepared, "package-lock.json"), { force: true });
    }
    let lock = await npm(["install", "--package-lock-only", "--ignore-scripts", "--no-audit", "--fund=false"], prepared);
    if (!lock.ok) return { ok: false, target: target.name, reason: "lock generation failed: " + lock.stderr.trim().split("\n").slice(-3).join(" | ") };
    if (badShape(readJson(path.join(prepared, "package-lock.json"), {}))) {
        if (target.kind !== "frontend") return { ok: false, target: target.name, reason: "the tree-derived lock has escaping or unflagged platform entries; reinstall this module's tree before capturing" };
        source = "capture-scratch";
        fs.mkdirSync(path.join(root, "runtime", "temporary"), { recursive: true });
        const scratch = fs.mkdtempSync(path.join(fs.realpathSync(path.join(root, "runtime", "temporary")), "capture-"));
        try {
            fs.copyFileSync(path.join(target.directory, "package.json"), path.join(scratch, "package.json"));
            lock = await npm(["install", "--package-lock-only", "--ignore-scripts", "--no-audit", "--fund=false"], scratch);
            if (!lock.ok) return { ok: false, target: target.name, reason: "scratch lock generation failed: " + lock.stderr.trim().split("\n").slice(-3).join(" | ") };
            fs.copyFileSync(path.join(scratch, "package-lock.json"), path.join(prepared, "package-lock.json"));
        } finally { fs.rmSync(scratch, { recursive: true, force: true }); }
    }
    if (target.kind === "frontend") fs.copyFileSync(path.join(prepared, "package-lock.json"), lockFile);
    // The prepared tree is stamped only when it matches the recorded lock exactly;
    // otherwise it stays unprepared and `install` must run (application stopped).
    const check = await npm(["ls", "--omit=dev", "--depth=0"], prepared);
    const parity = check.ok ? inventoryProblems(readJson(lockFile, {}), prepared) : ["npm ls failed"];
    if (parity.length) return { ok: true, target: target.name, lock: lockFile, dependencies: Object.keys(manifest.dependencies).length, note: [droppedNote, "lock recorded (" + source + "); the prepared tree does not match it (" + parity.slice(0, 2).join("; ") + (parity.length > 2 ? " +" + (parity.length - 2) : "") + ") and stays UNPREPARED until `install` runs with the application stopped"].filter(Boolean).join(" — ") };
    writeStamp(prepared, lockFile, source);
    return { ok: true, target: target.name, lock: lockFile, dependencies: Object.keys(manifest.dependencies).length, note: droppedNote || undefined };
}

// The deploy replaces the receipt only after install and verify. Older install
// stamps record only the lock, so the active receipt also proves the other inputs.
export function previousInstall(root) {
    // Native development has no deployed release receipt. Only a complete, matching local install stamp qualifies.
    if (process.platform === "darwin") return { npm: npmVersion(), localDarwin: true };
    const files = readJson(path.join(root, "runtime/releases/current-receipt.json"), null)?.files;
    return files && { files, npm: npmVersion() };
}

function canReuse(root, target, cwd, scripts, previous) {
    if (!previous?.npm) return false;
    const stamp = readJson(path.join(cwd, "node_modules", STAMP), null);
    if (stamp?.source !== "install" || stamp.node !== process.version || stamp.npm !== previous.npm) return false;
    if (stamp.lockFile !== path.join(target.directory, "package-lock.json") || fs.existsSync(path.join(cwd, ".npmrc"))) return false;
    if (process.platform === "darwin" && previous.localDarwin) {
        if (stamp.platform !== "darwin" || stamp.arch !== process.arch || !stamp.inputs) return false;
        for (const [name, hash] of Object.entries(installInputs(target.directory))) if (stamp.inputs[name] !== hash) return false;
        return verify(root, target).ok && !reviewedUseFailures(scripts, cwd);
    }
    if (previous.files[path.relative(root, stamp.lockFile)]?.sha256 !== stamp.lockSha256) return false;
    for (const [name, hash] of Object.entries(installInputs(target.directory))) {
        const entry = previous.files[path.relative(root, path.join(target.directory, name))];
        if ((entry ? entry.sha256 : null) !== hash) return false;
        // A stopped deployment can have installed a candidate that never activated.
        if (stamp.inputs !== undefined && stamp.inputs?.[name] !== hash) return false;
    }
    return verify(root, target).ok && !reviewedUseFailures(scripts, cwd);
}

// Keep the lease through the reuse check and any replacement. A plain install
// always runs npm ci, including when an operator wants to repair a damaged tree.
export async function install(root, target, previous) {
    const lockFile = path.join(target.directory, "package-lock.json");
    if (!fs.existsSync(lockFile)) return { ok: false, target: target.name, reason: "no package-lock.json — capture or update first" };
    const consistency = consistencyProblems(target);
    if (consistency.length) return { ok: false, target: target.name, reason: "manifest/lock inconsistent: " + consistency.join("; ") };
    const scripts = installScriptPlanFor(target);
    if (scripts.problems.length) return { ok: false, target: target.name, reason: "install scripts: " + scripts.problems.join("; ") };
    const cwd = target.kind === "frontend" ? target.buildDirectory : target.directory;
    return await withMutationLease(root, target.kind === "frontend" ? target.directory : cwd, async () => {
        if (target.kind === "frontend") {
            fs.mkdirSync(cwd, { recursive: true });
            fs.copyFileSync(path.join(target.directory, "package.json"), path.join(cwd, "package.json"));
            fs.copyFileSync(lockFile, path.join(cwd, "package-lock.json"));
        }
        if (canReuse(root, target, cwd, scripts, previous)) {
            if (process.platform === "darwin") {
                const { installNativePackages } = await import("../platform/darwin-packages.mjs");
                await installNativePackages(root, cwd, readJson(lockFile, {}), npm);
            }
            return { ok: true, target: target.name, reused: true };
        }
        const result = await npm(["ci", "--engine-strict", "--omit=dev", "--ignore-scripts", "--no-audit", "--fund=false"], cwd);
        if (!result.ok) return { ok: false, target: target.name, reason: "npm ci failed: " + result.stderr.trim().split("\n").slice(-4).join(" | ") };
        const problems = inventoryProblems(readJson(lockFile, {}), cwd);
        if (problems.length) return { ok: false, target: target.name, reason: "installed tree does not match the lock: " + problems.slice(0, 5).join("; ") };
        if (process.platform === "darwin") {
            const { installNativePackages } = await import("../platform/darwin-packages.mjs");
            await installNativePackages(root, cwd, readJson(lockFile, {}), npm);
        }
        const unprepared = await runReviewedScripts(scripts, cwd);
        if (unprepared) return { ok: false, target: target.name, reason: unprepared };
        writeStamp(cwd, lockFile, "install");
        return { ok: true, target: target.name };
    });
}

// consistency: the part of verify that is source, not preparation. A tree
// without node_modules (a candidate worktree, a checkout about to be published)
// can still prove that what it declares, pins and locks agree — which is what
// `install` refuses on, so a publish gated on this cannot stop at dependencies.
export function consistency(root, target) {
    const lockFile = path.join(target.directory, "package-lock.json");
    if (!fs.existsSync(lockFile)) return { ok: false, target: target.name, reason: "no package-lock.json" };
    const problems = consistencyProblems(target);
    if (problems.length) return { ok: false, target: target.name, reason: "manifest/lock inconsistent: " + problems.join("; ") };
    const scripts = installScriptPlanFor(target).problems;
    if (scripts.length) return { ok: false, target: target.name, reason: "install scripts: " + scripts.join("; ") };
    return { ok: true, target: target.name };
}

// verify: no network, no npm. "Prepared" means: manifest, declarations and
// lock agree; every applicable locked package is installed at its locked
// version (transitive included); and the tree was prepared for this Node major.
export function verify(root, target) {
    const lockFile = path.join(target.directory, "package-lock.json");
    const cwd = target.kind === "frontend" ? target.buildDirectory : target.directory;
    if (!fs.existsSync(lockFile)) return { ok: false, target: target.name, reason: "no package-lock.json (run: bash @boilerplate/tooling/dependencies.sh capture)" };
    const consistency = consistencyProblems(target);
    if (consistency.length) return { ok: false, target: target.name, reason: "manifest/lock inconsistent: " + consistency.slice(0, 3).join("; ") + " (pin the declaration, e.g. npm install <pkg>@<x.y.z>, and add it to package.json and the lock; `update " + target.name + "` instead re-resolves EVERY bare declaration of this root to latest)" };
    const stamp = readJson(path.join(cwd, "node_modules", STAMP), null);
    if (!stamp) return { ok: false, target: target.name, reason: "dependencies not prepared in " + cwd + " (run: bash @boilerplate/tooling/dependencies.sh install)" };
    if (stamp.lockSha256 !== sha256(lockFile)) return { ok: false, target: target.name, reason: "prepared tree is STALE against " + lockFile + " (run: bash @boilerplate/tooling/dependencies.sh install)" };
    if (stamp.nodeMajor !== runningMajor()) return { ok: false, target: target.name, reason: "prepared for Node " + stamp.node + ", running " + process.version + " (run: bash @boilerplate/tooling/dependencies.sh install)" };
    const problems = inventoryProblems(readJson(lockFile, {}), cwd);
    if (problems.length) return { ok: false, target: target.name, reason: "installed inventory differs from the lock: " + problems.slice(0, 3).join("; ") + (problems.length > 3 ? " (+" + (problems.length - 3) + ")" : "") + " (run: bash @boilerplate/tooling/dependencies.sh install)" };
    return { ok: true, target: target.name };
}

// update: the ONLY re-resolution. Declarations decide: bare → @latest,
// explicit → verbatim, flags preserved. Rewrites manifest + lock, installs,
// stamps. Callers commit the result once validation passes.
export async function update(root, target) {
    const cwd = target.kind === "frontend" ? target.buildDirectory : target.directory;
    return await withMutationLease(root, target.kind === "frontend" ? target.directory : cwd, () => updateUnderLease(root, target, cwd));
}
async function updateUnderLease(root, target, cwd) {
    const before = {};
    const specs = target.kind === "frontend" ? target.files.flatMap((f) => declarations(f.file)) : declarations(target.declarationFile);
    fs.mkdirSync(cwd, { recursive: true });
    if (target.kind === "frontend") {
        for (const file of ["package.json", "package-lock.json"]) if (fs.existsSync(path.join(target.directory, file))) fs.copyFileSync(path.join(target.directory, file), path.join(cwd, file));
    }
    const { manifest } = manifestFor(target, root);
    for (const name of Object.keys(manifest.dependencies)) before[name] = installedVersion(cwd, name);
    if (!fs.existsSync(path.join(cwd, "package.json"))) writeJson(path.join(cwd, "package.json"), { ...manifest, dependencies: {} });
    for (const { spec, flags } of specs) {
        const name = packageName(spec);
        const exact = name && name !== spec && /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(spec.slice(name.length + 1));
        const result = await npm(["install", "--no-audit", "--fund=false", ...(exact ? ["--save-exact"] : []), ...flags, updateSpec(spec)], cwd);
        if (!result.ok) return { ok: false, target: target.name, reason: "npm install " + updateSpec(spec) + " failed: " + result.stderr.trim().split("\n").slice(-3).join(" | ") };
    }
    // npm normalises every explicit range/tag to a caret of what it resolved;
    // the declaration is the meaning, so the manifest is restored to the
    // declared string and the lock root re-synced (versions stay as installed).
    {
        const manifest = readJson(path.join(cwd, "package.json"), {});
        let restored = false;
        for (const { spec } of specs) {
            const name = packageName(spec);
            if (!name || name === spec) continue;
            const declared = spec.slice(name.length + 1);
            if (manifest.dependencies?.[name] !== undefined && manifest.dependencies[name] !== declared) { manifest.dependencies[name] = declared; restored = true; }
        }
        if (restored) {
            writeJson(path.join(cwd, "package.json"), manifest);
            const sync = await npm(["install", "--package-lock-only", "--ignore-scripts", "--no-audit", "--fund=false"], cwd);
            if (!sync.ok) return { ok: false, target: target.name, reason: "lock re-sync after restoring declared ranges failed: " + sync.stderr.trim().split("\n").slice(-3).join(" | ") };
        }
    }
    const updated = readJson(path.join(cwd, "package.json"), {});
    const major = pinnedMajor(root);
    updated.engines = { ...(updated.engines || {}), node: ">=" + major + " <" + (major + 1) };
    updated.private = true;
    writeJson(path.join(cwd, "package.json"), updated);
    const lockFile = path.join(target.directory, "package-lock.json");
    if (target.kind === "frontend") {
        fs.mkdirSync(target.directory, { recursive: true });
        fs.copyFileSync(path.join(cwd, "package.json"), path.join(target.directory, "package.json"));
        fs.copyFileSync(path.join(cwd, "package-lock.json"), lockFile);
    }
    writeStamp(cwd, lockFile, "update");
    const changes = [];
    for (const name of Object.keys(updated.dependencies || {})) {
        const now = installedVersion(cwd, name);
        if (before[name] !== now) changes.push({ name, from: before[name] || null, to: now });
    }
    return { ok: true, target: target.name, changes };
}

// validate: prove a lock in ISOLATION — npm ci into a scratch directory from
// the committed manifest + lock, compare the FULL applicable inventory
// (transitive included) with the prepared tree, and import each declared
// backend package there. A lock that was resolved fresh (scratch capture or
// update) is reported as a NEW combination, not as "today's tested tree".
export async function validate(root, target, scratchBase) {
    const lockFile = path.join(target.directory, "package-lock.json");
    if (!fs.existsSync(lockFile)) return { ok: false, target: target.name, reason: "no lock" };
    const consistency = consistencyProblems(target);
    if (consistency.length) return { ok: false, target: target.name, reason: "manifest/lock inconsistent: " + consistency.join("; ") };
    const scripts = installScriptPlanFor(target);
    if (scripts.problems.length) return { ok: false, target: target.name, reason: "install scripts: " + scripts.problems.join("; ") };
    const prepared = target.kind === "frontend" ? target.buildDirectory : target.directory;
    const stamp = readJson(path.join(prepared, "node_modules", STAMP), null);
    const provenance = !stamp ? "unprepared" : stamp.source === "capture-tree" ? "captured from the tested tree" : stamp.source ? "resolved fresh (" + stamp.source + ") — a new combination" : "prepared, provenance unrecorded";
    const scratch = fs.mkdtempSync(path.join(scratchBase, "lock-"));
    try {
        fs.copyFileSync(path.join(target.directory, "package.json"), path.join(scratch, "package.json"));
        fs.copyFileSync(lockFile, path.join(scratch, "package-lock.json"));
        const ci = await npm(["ci", "--engine-strict", "--omit=dev", "--ignore-scripts", "--no-audit", "--fund=false"], scratch);
        if (!ci.ok) return { ok: false, target: target.name, provenance, reason: "isolated npm ci failed: " + ci.stderr.trim().split("\n").slice(-3).join(" | ") };
        const unprepared = await runReviewedScripts(scripts, scratch);
        if (unprepared) return { ok: false, target: target.name, provenance, reason: unprepared };
        const lock = readJson(lockFile, {});
        const isolated = inventoryProblems(lock, scratch);
        if (isolated.length) return { ok: false, target: target.name, provenance, reason: "isolated tree does not match its own lock: " + isolated.slice(0, 5).join("; ") };
        const parity = inventoryProblems(lock, prepared);
        if (parity.length) return { ok: false, target: target.name, provenance, reason: "prepared tree differs from the lock: " + parity.slice(0, 5).join("; ") + (parity.length > 5 ? " (+" + (parity.length - 5) + ")" : "") };
        const imports = [];
        const exemptions = target.kind === "frontend" ? new Set() : smokeExemptions(target.declarationFile);
        if (target.kind !== "frontend") {
            for (const name of Object.keys(readJson(path.join(scratch, "package.json"), {}).dependencies || {})) {
                // Resolve FIRST: a package without a root entry (subpath-only exports,
                // a `main` that does not exist, asset-only packages) is accepted as
                // present. A package that resolves must import cleanly — a missing
                // dependency inside its entry is a real failure.
                const problem = rootImportProblem(scratch, name, exemptions.has(name));
                if (problem) imports.push(name + ": " + problem);
            }
        }
        if (imports.length) return { ok: false, target: target.name, provenance, reason: "import failed: " + imports.join("; ") };
        const exempted = [...exemptions].filter((name) => (readJson(path.join(scratch, "package.json"), {}).dependencies || {})[name] !== undefined);
        return { ok: true, target: target.name, provenance: provenance + (exempted.length ? "; import-smoke exemptions: " + exempted.join(", ") : ""), dependencies: applicableEntries(lock).length };
    } finally {
        fs.rmSync(scratch, { recursive: true, force: true });
    }
}

// report: an EXPLICIT registry read (never at boot): what newer releases exist
// for each root's direct dependencies. Stage three schedules this.
export async function report(root, target) {
    const cwd = target.kind === "frontend" ? target.buildDirectory : target.directory;
    const result = await npm(["outdated", "--json", "--omit=dev"], cwd);
    let outdated;
    try { outdated = JSON.parse(result.stdout || "{}"); } catch { return { ok: false, target: target.name, reason: "npm outdated returned no JSON: " + result.stderr.trim().slice(0, 200) }; }
    const changes = Object.entries(outdated).map(([name, o]) => ({ name, from: o.current, to: o.latest, wanted: o.wanted }));
    return { ok: true, target: target.name, changes };
}

// ---------------------------------------------------------------- CLI ----
// Only `validate` needs scratch space; the offline verbs leave the tree untouched.
function scratchDirectory(root) {
    const scratchBase = path.join(root, "runtime", "temporary");
    fs.mkdirSync(scratchBase, { recursive: true });
    return scratchBase;
}
function invokedDirectly() {
    try { return process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); } catch { return false; }
}
if (invokedDirectly()) {
    const [verb = "list", ...rest] = process.argv.slice(2);
    const flags = new Set(rest.filter((a) => a.startsWith("--")));
    const selectors = rest.filter((a) => !a.startsWith("--"));
    let failed = false;
    try {
        const root = projectRoot();
        const application = flags.has("--application");
        if (application && (verb !== "capture" || selectors.length !== 1 || selectors[0] !== "frontend")) throw new Error("Usage: --application initializes application frontend ownership: dependencies.mjs capture frontend --application");
        const { backend, frontend } = list(root, { application });
        if (application && !frontend) throw new Error("Refusing --application: this project has no vue.sh declarations");
        const targets = [...backend, ...(frontend ? [frontend] : [])].filter((t) => selectors.length === 0 || selectors.some((s) => t.name.includes(s) || (s === "frontend" && t.kind === "frontend")));
        if (verb === "list") {
            for (const t of targets) process.stdout.write(t.kind + "\t" + t.name + "\t" + (fs.existsSync(path.join(t.directory, "package-lock.json")) ? "locked" : "UNLOCKED") + "\t" + t.directory + "\n");
        } else if (["capture", "install", "verify", "consistency", "update", "validate", "report"].includes(verb)) {
            if (verb !== "verify" && verb !== "consistency") {
                const pin = pinnedMajor(root);
                if (runningMajor() !== pin && !flags.has("--allow-node-mismatch")) throw new Error("running Node " + process.version + " but the project pins major " + pin + " — run through the pinned Node (or --allow-node-mismatch for capture only)");
            }
            // --quiet (the release's remote script) prints only what needs a reader: failures, notes
            // and real version changes, then one count; every target is still processed.
            const quiet = flags.has("--quiet");
            const reuse = verb === "install" && flags.has("--reuse");
            const previous = reuse ? previousInstall(root) : undefined;
            let passed = 0;
            let reused = 0;
            for (const t of targets) {
                let result;
                if (verb === "install") result = await install(root, t, previous);
                else if (verb === "validate") result = await validate(root, t, scratchDirectory(root));
                else result = await ({ capture, verify, consistency, update, report })[verb](root, t);
                if (!result.ok) failed = true;
                else passed++;
                if (result.reused) reused++;
                if (quiet && result.ok && !result.note && !result.changes?.length) continue;
                process.stdout.write((result.ok ? "ok   " : "FAIL ") + verb + " " + t.name + (result.reason ? " — " + result.reason : "") + (result.note ? " — " + result.note : "") + (result.provenance ? " [" + result.provenance + "]" : "") + (result.changes ? " — " + (result.changes.length ? result.changes.map((c) => c.name + " " + (c.from || "∅") + "→" + c.to).join(", ") : "no changes") : "") + "\n");
            }
            const counts = reuse ? ` (${reused} reused, ${passed - reused} installed)` : "";
            if (quiet || reuse) process.stdout.write((failed ? "FAIL " : "ok   ") + verb + " " + passed + " of " + targets.length + " target(s)" + counts + "\n");
        } else {
            throw new Error("Usage: dependencies.mjs list|capture|install [--reuse]|verify|consistency|update|validate|report [module-name-fragment|frontend ...] [--allow-node-mismatch] [--quiet] | capture frontend --application");
        }
    } catch (error) {
        process.stderr.write("dependencies: " + error.message + "\n");
        process.exit(error.message.startsWith("Usage") ? 64 : 1);
    }
    process.exit(failed ? 1 : 0);
}
