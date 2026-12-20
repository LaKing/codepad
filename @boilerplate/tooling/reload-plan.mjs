#!/usr/bin/env node
// @DOC Plans a scoped reload: maps changed module paths to the threads that load them, orders the restart waves, or decides an explicit full restart.
//
// Usage: node @boilerplate/tooling/reload-plan.mjs --registry <file> [--root <dir>]... [--with-tester] [--running a,b] [--json] <path>...
//
// <file> is the live thread registry, {"dev": bool, "threads": {"<name>": ß.thread(name)}}, which
// reload.sh takes from the running instance; the selftests hand in synthetic ones. Boot-free: the tree
// is read, nothing is started. Exit 0 with a plan (scoped, full, none or refused), 2 on a usage error
// (an unknown module, a path outside the roots, an unreadable registry).
//
// Why each rule holds, with sources: @boilerplate/documentation/scoped-reload.md.

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadParser } from "./import-specifiers.mjs";
import { createHosting } from "./reload-hosting.mjs";

const SELF = fs.realpathSync(fileURLToPath(import.meta.url));
const COLLECTION = /-(general|loaders|modules)$/;
// These deployment tools and fixtures run in new processes. Service control and boot tooling retain the full restart rule.
const OFFLINE_TOOL = /^(?:(?:build-frontend|tests|verify(?:-restart)?)\.sh|(?:test|quick|release|contract|format)-[\w-]+\.(?:mjs|sh)|(?:import-specifiers|reload-(?:plan|hosting|importers|targeting))\.mjs)$/;
// The tester's run IS the full selftest sweep; running it beside the module selftests this command
// prepares gives false failures (verify.sh, wait_for_boot_selftests), so it is re-run only on request.
const TESTER = "tester";
const TESTER_DEFERRED = "not re-run: its run is the full selftest sweep, which must not overlap the module selftests; it has exited, so no process holds old code; pass --with-tester";
const DOCUMENTATION = "framework documentation, imported by no code; route.changelog reads the changelog text on its first request per thread and keeps it, so /changelog.txt refreshes at the next full restart";
const TASK_HAZARD ="a task that exits before signalling ready stops the whole application, as at boot (core/thread-supervisor.mjs onThreadEnd)";

function usage(message) {
    process.stderr.write("reload-plan: " + message + "\n");
    process.exit(2);
}

function parseArgs(argv) {
    const options = { roots: [], paths: [], running: [], withTester: false, json: false, registry: null };
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === "--registry") options.registry = argv[++i];
        else if (arg === "--root") options.roots.push(path.resolve(argv[++i]));
        else if (arg === "--running") options.running = (argv[++i] || "").split(",").filter(Boolean);
        else if (arg === "--with-tester") options.withTester = true;
        else if (arg === "--json") options.json = true;
        else if (arg.startsWith("--")) usage("unknown option " + arg);
        else options.paths.push(arg);
    }
    if (!options.registry) usage("--registry <file> is required");
    if (options.paths.length === 0) usage("name at least one <collection>/<module>[/<path>]");
    if (options.roots.length === 0) options.roots.push(process.cwd());
    return options;
}

function readRegistry(file) {
    let registry;
    try {
        registry = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch (error) {
        usage("cannot read the registry " + file + ": " + error.message);
    }
    if (!registry || typeof registry.threads !== "object" || registry.threads === null) usage("the registry " + file + " has no threads object");
    return registry;
}

// A path relative to a root, or an absolute path inside one; never one that climbs out.
function relativeSegments(arg, roots) {
    let rel = arg.replace(/^\.\//, "").replace(/\/+$/, "");
    if (path.isAbsolute(rel)) {
        const root = roots.find((r) => rel === r || rel.startsWith(r + path.sep));
        if (!root) return null;
        rel = path.relative(root, rel);
    }
    const segs = rel.split("/").filter(Boolean);
    return segs.length === 0 || segs.includes("..") ? null : segs;
}

function classifyArgument(arg, roots, hosting) {
    const segs = relativeSegments(arg, roots);
    if (!segs) return { arg, error: "not a path inside the project root" };
    // Every change adds a changelog entry under @boilerplate/documentation/, so without this row no change could
    // ever be scoped. No code imports that tree: route.changelog reads the changelog text on its first request per thread and keeps it, the aid
    // and the manual search read on request; a scoped reload leaves /changelog.txt one entry behind until the next
    // full restart.
    if (segs[0] === "@boilerplate" && (segs[1] === "documentation" || segs.at(-1).endsWith(".md"))) return { arg, threads: [], why: DOCUMENTATION, readers: [] };
    if (segs.length === 3 && segs[0] === "@boilerplate" && segs[1] === "tooling" && OFFLINE_TOOL.test(segs[2]))
        return { arg, threads: [], why: "offline tool, loaded on the next invocation", readers: [] };
    if (segs[0] === "@boilerplate") return { arg, full: "@boilerplate/ is imported by the master and by every thread's core; only a full restart reloads it" };
    if (!COLLECTION.test(segs[0])) return { arg, full: segs[0] + " is outside every module collection (entry file, config or instance state)" };
    if (segs.length === 2 && segs[1] === "documentation.md") return { arg, threads: [], why: "collection documentation", readers: [] };
    if (segs.length < 2) return { arg, error: "name a module: <collection>/<module>[/<path>]" };
    const m = hosting.find(segs[0], segs[1]);
    if (!m) return { arg, error: "no module " + segs[0] + "/" + segs[1] + " in " + roots.join(", ") };
    const r = hosting.host(m, segs.slice(2));
    if (r.full) return { arg, full: r.full };
    return { arg, threads: [...r.threads].sort(), why: r.why, readers: r.readers, importers: r.importers ?? [] };
}

// Dependency waves: a thread restarts only after every restarted dependency of it is ready again, a task
// such as a production builder included (the boot order, core/thread-supervisor.mjs tryStartPending). Among the threads
// whose dependencies are done, services go first, then tasks, and the tester (its run is the whole
// selftest sweep) last; that preference never overrides a dependency, so a service that depends on the
// tester waits for it. A dependency cycle would block forever, so its threads share the last wave.
function waves(set, threads) {
    const left = new Set(set);
    const out = [];
    const isTask = (t) => (threads[t].lifecycle || "service") === "task";
    while (left.size > 0) {
        const ready = [...left].filter((t) => [].concat(threads[t].dependency ?? []).every((d) => !left.has(d))).sort();
        if (ready.length === 0) return [...out, [...left].sort()];
        const services = ready.filter((t) => !isTask(t));
        const tasks = ready.filter((t) => isTask(t) && t !== TESTER);
        const wave = services.length > 0 ? services : tasks.length > 0 ? tasks : ready;
        wave.forEach((t) => left.delete(t));
        out.push(wave);
    }
    return out;
}

export function plan({ registry, roots, paths, running = [], withTester = false, parser, readdir, hosting = createHosting({ roots, registry, parser, readdir }) }) {
    const args = paths.map((p) => classifyArgument(p, roots, hosting));
    const errors = args.filter((a) => a.error);
    if (errors.length > 0) return { action: "error", args, errors: errors.map((a) => a.arg + ": " + a.error) };
    const reasons = args.filter((a) => a.full).map((a) => a.arg + ": " + a.full);
    // An unreadable module file is a reader whose threads are unknown; a scope could miss its thread.
    for (const failure of hosting.failures) reasons.push("reader discovery incomplete: " + failure);
    if (reasons.length > 0) return { action: "full", args, reasons, waves: [], tasks: [] };
    const union = new Set(args.flatMap((a) => a.threads));
    const lifecycle = (t) => registry.threads[t]?.lifecycle || "service";
    const tasks = [];
    for (const t of [...union].filter((t) => lifecycle(t) === "task").sort()) {
        if (running.includes(t)) tasks.push({ thread: t, state: "running", note: "still running its current run; a restart would kill it mid-run — wait for it to finish" });
        else if (t === TESTER && !withTester) tasks.push({ thread: t, state: "deferred", note: TESTER_DEFERRED });
        else tasks.push({ thread: t, state: "rerun", note: TASK_HAZARD });
    }
    const refused = tasks.filter((t) => t.state === "running").map((t) => "task " + t.thread + " is " + t.note);
    if (refused.length > 0) return { action: "refused", args, reasons: refused, waves: [], tasks };
    const rerun = tasks.filter((t) => t.state === "rerun").map((t) => t.thread);
    const restart = [...union].filter((t) => (lifecycle(t) !== "task" && lifecycle(t) !== "manual") || rerun.includes(t));
    const ordered = waves(restart, registry.threads);
    return { action: ordered.length > 0 ? "scoped" : "none", args, reasons: [], waves: ordered, tasks };
}

export function format(result, root) {
    const show = (source) => (root && source.startsWith(root + path.sep) ? source.slice(root.length + 1) : source);
    const lines = ["reload-plan 1", "action " + result.action];
    for (const a of result.args) {
        if (a.full) lines.push("arg " + a.arg + " -> FULL (" + a.full + ")");
        else if (!a.error) lines.push("arg " + a.arg + " -> " + (a.threads.join(",") || "none") + " (" + a.why + ")");
        for (const r of a.readers || []) lines.push("  reader " + show(r.source) + " -> " + (r.threads.join(",") || "none"));
    }
    (result.waves || []).forEach((wave, i) => lines.push("wave " + (i + 1) + " " + wave.join(",")));
    for (const t of result.tasks || []) lines.push("task " + t.thread + " " + t.state + " — " + t.note);
    for (const r of result.reasons || []) lines.push("reason " + r);
    return lines.join("\n");
}

function isEntryPoint() {
    try {
        return typeof process.argv[1] === "string" && SELF === fs.realpathSync(path.resolve(process.argv[1]));
    } catch {
        return false;
    }
}

if (isEntryPoint()) {
    const parser = loadParser();
    if (parser === null) {
        const child = spawnSync(process.execPath, ["--expose-internals", ...process.execArgv, ...process.argv.slice(1)], { stdio: "inherit" });
        process.exit(child.status ?? 2);
    }
    const options = parseArgs(process.argv.slice(2));
    const result = plan({ ...options, registry: readRegistry(options.registry), parser });
    if (result.action === "error") usage(result.errors.join("\n             "));
    process.stdout.write((options.json ? JSON.stringify(result) : format(result, options.roots[0])) + "\n");
}
