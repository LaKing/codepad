// @DOC Plan writes by physical owner. Prepare the shared framework once and the application only for its own packages.
import fs from "node:fs";
import path from "node:path";
import { discoverThreads } from "../core/thread-discovery.mjs";
import { cliSocketPath, maildirSocketPath } from "../core/unix-sockets.mjs";
import { datastoreLayout } from "../core/datastore-paths.mjs";
import { verifyLocalIdentity } from "./local-tls.mjs";
import { prepareRunner } from "./defaults.mjs";
import { nativePackages, verifyNativePackages } from "./darwin-packages.mjs";
import { rootImportProblem, frameworkRootOf, projectRoot, owningProject, list, install, previousInstall } from "../tooling/dependencies.mjs";

const root = projectRoot();
const framework = frameworkRootOf(root);
const plan = [];
for (const project of new Set([framework, root])) {
    const { backend, frontend } = list(project);
    for (const target of [...backend, ...(frontend ? [frontend] : [])]) {
        const owner = owningProject(target.directory);
        if (owner === project) plan.push({ project, target });
        else if (target.kind === "frontend" || owner !== framework || project === framework) throw new Error("Cannot prepare " + target.name + " owned by " + owner);
    }
}
if (process.argv[2] === "--list") {
    for (const { project, target } of plan) process.stdout.write(project + " " + target.name + "\n");
} else if (process.argv[2] === "--verify" && process.platform === "darwin") {
    verifyLocalIdentity(root);
    // CLI paths include long manual thread names. Reject these before the launcher provisions its database.
    const { THREADS, modules_composed: modules } = await discoverThreads({}, { cwd: root });
    for (const name of Object.keys(THREADS)) cliSocketPath(path.join(root, "runtime/processes"), name);
    if (modules.has("maildir")) maildirSocketPath(datastoreLayout(root).maildir);
    for (const { target } of plan) {
        const cwd = target.kind === "frontend" ? target.buildDirectory : target.directory;
        const lock = JSON.parse(fs.readFileSync(path.join(target.directory, "package-lock.json"), "utf8"));
        verifyNativePackages(cwd, nativePackages(lock, process.arch));
        for (const name of ["sharp", "zeromq", "esbuild", "rolldown", "lightningcss", "@napi-rs/canvas"]) {
            if (!lock.packages["node_modules/" + name]) continue;
            const problem = rootImportProblem(cwd, name);
            if (problem) throw new Error(target.name + " failed to load " + name + ": " + problem);
        }
    }
} else {
    if (process.platform !== "darwin" || process.argv[2] !== "--install") throw new Error("Use macos.sh prepare on the target Mac");
    prepareRunner(root);
    const previous = new Map();
    for (const { project, target } of plan) {
        if (!previous.has(project)) previous.set(project, previousInstall(project));
        const result = await install(project, target, previous.get(project));
        if (!result.ok) throw new Error(target.name + ": " + result.reason);
        process.stdout.write((result.reused ? "Reused " : "Prepared ") + target.name + "\n");
    }
}
