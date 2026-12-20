#!/usr/bin/env node
// @DOC Report of the migration modules: asks every deployment of a project which migrations it has recorded complete, and names the modules that could be deleted from the source tree.
//
// A migration module (a module with a migration.json in a *migration-modules collection; @migration-modules/documentation.md)
// runs once per deployment; a completed one is not loaded, so it costs nothing and may stay. This report shows where
// each one stands. A module recorded complete on EVERY deployment MAY be deleted as housekeeping; the price is that an
// older copy of the data restored later would no longer be migrated. Read-only: per deployment one SSH call that runs
// the instance's own `cli.sh migrations --json` (the worker lists its modules and reads its records).
//
// Usage, from the project root of the source checkout:
//   node @boilerplate/tooling/migrations-report.mjs                 # the deployments of ./deployments.txt
//   node @boilerplate/tooling/migrations-report.mjs <name>=<ssh target>:<instance root> ...
//   node @boilerplate/tooling/migrations-report.mjs --from <name>=<file.json> ...   # a saved `cli.sh migrations --json`
//   node @boilerplate/tooling/migrations-report.mjs --json          # the report as JSON
//
// deployments.txt: one "<name> <ssh target> <instance root>" per line, `#` comments. It lists the deployments that
// hold data (stage and production), not throwaway instances.
//
// A deployment that cannot be asked (unreachable, stopped, or running a version without the command) is `unknown`,
// and unknown never marks a module deletable. A framework migration is in every application's tree: it is deletable
// from the framework only when the report of every application says so.
//
// Exit codes: 0 the report is complete, 1 usage or no deployment named, 2 the tree could not be read or holds a
// migration module whose declaration is unreadable, 3 at least one deployment is unknown (the report is printed).

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { inventory } from "./check-module-names.mjs";
import { readFrameworkCollections } from "./module-dirs-allow.mjs";

const SELF = fs.realpathSync(fileURLToPath(import.meta.url));
const DEPLOYMENTS_FILE = "deployments.txt";
// The boot's rules (@boilerplate/core/module-manager.mjs MIGRATION_COLLECTION, and
// @migration-modules/migration-runner/include/migrationModules.mjs); the runner's selftest pins that they agree.
export const MIGRATION_COLLECTION = /migration-modules$/;
export const DECLARATION = "migration.json";
export const STAMP = "migration.version";
// Root runs the instance's CLI as the instance account, as the stage tooling does.
const REMOTE =
    'cd "$1" && if [ "$(id -u)" -eq 0 ]; then exec runuser -u codepad -- bash @boilerplate/tooling/cli.sh migrations --json; else exec bash @boilerplate/tooling/cli.sh migrations --json; fi';

// { id, module, collection, record, stamp } of one migration module directory, as the runner reads it.
export function describeMigration({ collection, module, directory }) {
    const declared = JSON.parse(fs.readFileSync(path.join(directory, DECLARATION), "utf8"));
    if (declared === null || typeof declared !== "object" || Array.isArray(declared)) throw new Error("must hold an object");
    const id = declared.id === undefined ? module : declared.id;
    if (typeof id !== "string" || id.trim() === "") throw new Error("has an empty id");
    let stamp = null;
    try {
        stamp = fs.readFileSync(path.join(directory, STAMP), "utf8").trim() || null;
    } catch (error) {
        if (error.code !== "ENOENT") throw error;
    }
    return { id, module, collection, record: declared.record, stamp };
}

// Every migration module of the tree: { id, module, collection, record, stamp, path }, and the unreadable ones.
export function migrationModules(root) {
    const { entries, failures } = inventory([root]);
    const files = [];
    const unreadable = [];
    for (const { collection, module } of entries) {
        if (!MIGRATION_COLLECTION.test(collection)) continue;
        const directory = path.join(root, collection, module);
        if (!fs.existsSync(path.join(directory, DECLARATION))) continue;
        try {
            files.push({ ...describeMigration({ collection, module, directory }), path: path.join(collection, module) });
        } catch (error) {
            unreadable.push(path.join(collection, module, DECLARATION) + ":1 " + error.message);
        }
    }
    return { files, unreadable, failures };
}

export function readDeployments(file) {
    const deployments = [];
    for (const [index, raw] of fs.readFileSync(file, "utf8").split("\n").entries()) {
        const line = raw.replace(/#.*$/, "").trim();
        if (line === "") continue;
        const parts = line.split(/\s+/);
        if (parts.length !== 3) throw new Error(file + ":" + (index + 1) + ": expected <name> <ssh target> <instance root>");
        deployments.push({ name: parts[0], target: parts[1], root: parts[2] });
    }
    return deployments;
}

// The `cli.sh migrations --json` answer inside the CLI's output, or the reason there is none.
export function parseAnswer(text) {
    const line = text.split("\n").find((entry) => entry.trimStart().startsWith('{"deployment"'));
    if (!line)
        return {
            unknown: text.includes("Bad command")
                ? "the deployment runs a version without the migrations command"
                : "no answer: " + (text.trim().split("\n").pop() || "empty output").slice(0, 200),
        };
    try {
        return { answer: JSON.parse(line.trim()) };
    } catch (error) {
        return { unknown: "unreadable answer: " + error.message };
    }
}

function ask(deployment) {
    if (deployment.file) {
        try {
            return parseAnswer(fs.readFileSync(deployment.file, "utf8"));
        } catch (error) {
            return { unknown: "could not read " + deployment.file + ": " + (error.code ?? error.message) };
        }
    }
    const result = spawnSync("ssh", ["-o", "BatchMode=yes", "-o", "ConnectTimeout=20", deployment.target, "bash -c " + quote(REMOTE) + " _ " + quote(deployment.root)], {
        encoding: "utf8",
        timeout: 120000,
    });
    if (result.error) return { unknown: "ssh failed: " + result.error.message };
    const output = (result.stdout || "") + (result.stderr || "");
    const parsed = parseAnswer(output);
    if (parsed.unknown && result.status !== 0 && !output.includes("Bad command"))
        return { unknown: "exit " + result.status + ": " + (output.trim().split("\n").pop() || "no output").slice(0, 200) };
    return parsed;
}

function quote(text) {
    return "'" + text.replace(/'/g, "'\\''") + "'";
}

// → [{ ...file, states: { <deployment>: "complete <when>" | "pending…" | "not deployed" | "unknown: …" }, deletable }]
export function verdicts(files, answers) {
    return files.map((file) => {
        const states = {};
        let deletable = answers.length > 0;
        for (const { name, answer, unknown } of answers) {
            const entry = answer?.migrations?.find((migration) => migration.id === file.id);
            if (unknown) states[name] = "unknown: " + unknown;
            else if (!entry) states[name] = "not deployed (the deployment's tree has no such module)";
            else if (entry.state === "complete") states[name] = "complete " + entry.completedAt + " (" + (entry.version ?? "?") + ")";
            else states[name] = "pending" + (entry.error ? ", failed: " + entry.error : entry.attemptedAt ? ", work left at " + entry.attemptedAt : ", not run yet");
            if (!states[name].startsWith("complete ")) deletable = false;
        }
        return { ...file, states, deletable };
    });
}

function main(argv) {
    const json = argv.includes("--json");
    const deployments = [];
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === "--json") continue;
        const saved = arg === "--from";
        const spec = saved ? argv[++i] : arg;
        const match = saved ? /^([^=]+)=(.+)$/.exec(spec || "") : /^([^=]+)=([^:]+):(\/.*)$/.exec(spec);
        if (!match) {
            console.error("migrations-report: expected <name>=<ssh target>:<instance root> or --from <name>=<file.json>, got " + spec);
            return 1;
        }
        deployments.push(saved ? { name: match[1], file: match[2] } : { name: match[1], target: match[2], root: match[3] });
    }
    const root = process.cwd();
    if (deployments.length === 0) {
        try {
            deployments.push(...readDeployments(path.join(root, DEPLOYMENTS_FILE)));
        } catch (error) {
            console.error("migrations-report: name the deployments, or list them in " + DEPLOYMENTS_FILE + " (" + (error.code ?? error.message) + ")");
            return 1;
        }
    }
    if (deployments.length === 0) {
        console.error("migrations-report: " + DEPLOYMENTS_FILE + " names no deployment");
        return 1;
    }
    const { files, unreadable, failures } = migrationModules(root);
    for (const failure of failures) console.error("migrations-report: " + failure);
    for (const line of unreadable) console.error(line);
    if (failures.length > 0 || unreadable.length > 0) return 2;

    const answers = deployments.map((deployment) => ({ name: deployment.name, ...ask(deployment) }));
    const framework = readFrameworkCollections();
    const report = verdicts(files, answers).map((file) => ({ ...file, framework: framework.has(file.collection) }));
    const unknown = answers.filter((answer) => answer.unknown);
    if (json) {
        console.log(
            JSON.stringify(
                {
                    deployments: answers.map(({ name, answer, unknown: why }) => ({
                        name,
                        ...(why ? { unknown: why } : { deployment: answer.deployment, retired: answer.retired }),
                    })),
                    migrations: report,
                },
                null,
                2,
            ),
        );
        return unknown.length > 0 ? 3 : 0;
    }
    console.log(files.length + " migration module(s) in " + root + ", " + deployments.length + " deployment(s): " + deployments.map((d) => d.name).join(", "));
    for (const { name, unknown: why } of unknown) console.log("UNKNOWN " + name + ": " + why);
    for (const file of report) {
        console.log(
            "\n" +
                (file.deletable ? "COMPLETE EVERYWHERE " : "not everywhere      ") +
                file.path +
                "  (" +
                file.id +
                ", " +
                (file.stamp ? "stamped " + file.stamp : "unstamped") +
                ")",
        );
        for (const [name, state] of Object.entries(file.states)) console.log("        " + name + ": " + state);
        if (file.deletable && file.framework) console.log("        framework module: deletable only when the report of every application says COMPLETE EVERYWHERE");
    }
    const deletable = report.filter((file) => file.deletable);
    console.log("\n" + deletable.length + " of " + files.length + " module(s) are recorded complete on every deployment.");
    if (deletable.length > 0) console.log("They cost nothing and may stay. Deleting one is optional housekeeping (@migration-modules/documentation.md, Optional deletion).");
    return unknown.length > 0 ? 3 : 0;
}

if (fs.realpathSync(process.argv[1] || "") === SELF) process.exit(main(process.argv.slice(2)));
