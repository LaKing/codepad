#!/usr/bin/env node
// @DOC Command line of the affected selftests (--affected, --plan, --explain, --json, --full) and of the data a plan is made from (--inspect). tests.sh starts it.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadParser } from "./import-specifiers.mjs";
import { serializeReceipt } from "./release-receipt.mjs";
import { captureTree, readRegistry, sha256OfFile, storedResult } from "./selftest-candidate.mjs";
import { diffSnapshots, loadBaseline, snapshotTree } from "./selftest-diff.mjs";
import { executePlan, EXIT_CODES, missingText } from "./selftest-dispatch.mjs";
import { formatExecution, formatExplanation } from "./selftest-explain.mjs";
import { applicationId, buildStaticInventory, discoverThreadRegistry } from "./selftest-inventory.mjs";
import { buildSelftestPlan } from "./selftest-plan.mjs";
import { captureResources, readResourceSnapshot } from "./selftest-resource-files.mjs";
import { diffResourceSnapshots } from "./selftest-resources.mjs";
import { readState } from "./selftest-state.mjs";
import { cliStarter, compareRegistrations, modeOf, readServices } from "./selftest-services.mjs";

const SELF = fs.realpathSync(fileURLToPath(import.meta.url));
export const ANSWER_SCHEMA = "selftest-affected/v1";
// What --inspect prints as JSON. --baseline reads a `snapshot` file back, --baseline-resources and --resources a `resources` file.
const INSPECT = ["inventory", "snapshot", "resources", "diff"];
// Maps, not objects: an argument such as `constructor` is the name of an inherited property.
const FLAGS = new Map(Object.entries({ "--affected": "affected", "--full": "full", "--plan": "planOnly", "--explain": "explain", "--json": "json", "--skip-heavy": "skipHeavy" }));
const VALUES = new Map(
    Object.entries({
        "--extra": "extra",
        "--inspect": "inspect",
        "--baseline": "baseline",
        "--candidate": "candidate",
        "--baseline-resources": "baselineResources",
        "--resources": "candidateResources",
        "--formats": "formats",
        "--registry": "registry",
        "--state": "state",
        "--starter": "starter",
        "--receipt": "receipt",
    }),
);

class UsageError extends Error {}

function parseCliArgs(argv) {
    const opts = {};
    for (const name of FLAGS.values()) opts[name] = false;
    for (const name of VALUES.values()) opts[name] = null;
    Object.assign(opts, { extra: [], filters: [] });
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (FLAGS.has(a)) opts[FLAGS.get(a)] = true;
        else if (VALUES.has(a)) {
            // The next option is no value: `--baseline --plan` must not run tests because the word --plan was taken as a file.
            const value = argv[++i];
            if (value === undefined || value === "" || value === "=" || value.startsWith("--")) throw new UsageError(a + " needs a value");
            if (a === "--extra") opts.extra.push(value);
            else if (opts[VALUES.get(a)] !== null) throw new UsageError(a + " is given twice");
            else opts[VALUES.get(a)] = value;
        } else if (a.startsWith("-")) throw new UsageError("unknown option: " + a);
        else if (a === "" || a === "=") throw new UsageError("an empty filter selects nothing by name");
        else opts.filters.push(a);
    }
    if (opts.inspect !== null && !INSPECT.includes(opts.inspect)) throw new UsageError("--inspect is one of " + INSPECT.join(", ") + ", got " + opts.inspect);
    return opts;
}

// What stage-selftest-thread.mjs needs of its driver. STAGE_SELFTEST_TIMES is for tests only, as in stage-selftest-run.mjs.
function driver(root, print) {
    const [retry, total, notice, limit] = (process.env.STAGE_SELFTEST_TIMES || "15 1200 30 10").split(" ").map((s) => Number(s) * 1000);
    const wakers = new Set();
    const ctx = {
        instance: root,
        tooling: path.dirname(SELF),
        state: path.join(root, "runtime/selftest-affected"),
        deadline: Date.now() + total,
        cancelled: false,
        times: { retry, notice, limit },
    };
    const sleep = (ms) =>
        new Promise((resolve) => {
            const end = () => {
                wakers.delete(end);
                clearTimeout(timer);
                resolve();
            };
            const timer = setTimeout(end, ms);
            wakers.add(end);
        });
    return Object.assign(ctx, { print, sleep, wake: () => [...wakers].forEach((end) => end()), fail: (name, entry, text) => print(name + ": (" + entry + ") " + text) });
}

// NODE_ENV is the run mode the master and the threads.mjs files read (core/unit-mode.mjs); absent is development.
const discover = (root, parser, dev = process.env.NODE_ENV !== "production") => discoverThreadRegistry({ root, parser, dev });

// The registry, the services and the test population of one run. Where a service is missing, its tests come from the source only.
async function readPopulation({ opts, root, application, parser, ctx }) {
    const starter = opts.starter ?? cliStarter(root);
    let registry = opts.registry ? readRegistry(path.resolve(opts.registry)) : discover(root, parser);
    // Threads that are not known completely are not asked: such a plan is incomplete whatever they answer.
    let services = registry.failures?.length ? new Map() : await readServices({ ctx, starter, registry });
    let mode = modeOf(services);
    const problems = [];
    if (mode !== null && registry.dev !== (mode === "development")) {
        // The shell of an operator does not have the NODE_ENV of the services; the declarations depend on it.
        if (opts.registry) problems.push("the thread registry is not for the " + mode + " mode of the running services");
        else {
            registry = discover(root, parser, mode === "development");
            services = await readServices({ ctx, starter, registry });
            mode = modeOf(services);
        }
    }
    const states = [...services.values()];
    const options = { benchmarks: true, skipHeavy: opts.skipHeavy, ephemeral: states.some((s) => s.ephemeral) };
    const inventory = buildStaticInventory({ root, application, registry, parser, options });
    const isRunning = states.some((s) => s.state === "running");
    const compared =
        isRunning && !inventory.incomplete.length ? await compareRegistrations({ ctx, starter, services, staticInventory: inventory, skipHeavy: opts.skipHeavy }) : null;
    if (!isRunning) mode = registry.dev ? "development" : "production";
    return { inventory, services, mode, pending: compared?.pending, problems: [...problems, ...(compared?.problems ?? [])], starter, registry };
}

// Returns { answer, text }: the document of --json, and what a person reads.
async function affected({ opts, root, application, parser, receiptFile, baselinePath }) {
    const stateFile = opts.state ? path.resolve(opts.state) : path.join(root, "runtime/selftest-affected/state.json");
    // The lines of the threads never mix with the document.
    const ctx = driver(root, (line) => (opts.json ? process.stderr : process.stdout).write(line + "\n"));
    const receiptSha256 = sha256OfFile(receiptFile);
    const loaded = loadBaseline(baselinePath);
    const candidate = captureTree({ root, application, parser });
    const population = await readPopulation({ opts, root, application, parser, ctx });
    const sides = [opts.baselineResources, opts.candidateResources];
    const compared = sides.some((file) => file !== null) && diffResourceSnapshots({ baseline: readResourceSnapshot(sides[0]), candidate: readResourceSnapshot(sides[1]) });
    const plan = buildSelftestPlan({
        ...population,
        diff: diffSnapshots({ loaded, candidate }),
        before: loaded.content ?? null,
        after: candidate.content,
        recordOf: (module) => storedResult(root, module),
        state: readState(stateFile),
        // Information only: which tests read a record or a stored definition is no part of the module rule.
        data: compared
            ? { changes: compared.events.map(({ key, change }) => ({ key, change })), uncertainties: compared.uncertainties.map(({ code, reason }) => ({ code, reason })) }
            : null,
        receiptSha256,
        full: opts.full,
        skipHeavy: opts.skipHeavy,
        extraScopes: opts.extra,
        filters: opts.filters,
    });
    if (opts.planOnly) {
        // The plan of a tree without its services is still worth reading, but it is not one that can run now.
        const missing = plan.status !== "incomplete" && plan.missingServices.length > 0;
        const outcome = missing ? "missing-service" : ["incomplete", "filter-empty"].includes(plan.status) ? plan.status : "planned";
        return { answer: { outcome, error: missing ? missingText(plan) : null, plan }, text: formatExplanation(plan) };
    }
    if (opts.explain && !opts.json) process.stdout.write(formatExplanation(plan) + "\n\n");
    const { starter, registry } = population;
    const readIdentity = async (what = { candidate: true }) => ({
        candidateDigest: what.candidate ? snapshotTree({ root, application }).digest : null,
        receiptSha256: sha256OfFile(receiptFile),
        services: await readServices({ ctx, starter, registry }),
    });
    const execution = await executePlan({ plan, ctx, stateFile, readIdentity });
    return { answer: { outcome: execution.outcome, error: execution.error, plan, execution }, text: formatExecution(execution) };
}

// Returns the exit code and never calls process.exit(): that drops the part of the answer a pipe has not taken yet.
async function main(opts) {
    const parser = loadParser();
    if (parser === null) return spawnSync(process.execPath, ["--expose-internals", SELF, ...process.argv.slice(2)], { stdio: "inherit" }).status ?? 1;
    const root = path.resolve(opts.candidate ?? ".");
    const defaultReceipt = path.join(root, "runtime/releases/current-receipt.json");
    const receiptFile = opts.receipt ? path.resolve(opts.receipt) : defaultReceipt;
    const ownBaseline = path.join(root, "runtime/selftest-affected/baseline.json");
    const baselinePath = opts.baseline ? path.resolve(opts.baseline) : fs.existsSync(ownBaseline) ? ownBaseline : receiptFile;
    // A named starter is the application (ß.STARTER): a tree without deployment-scope.json does not name its own.
    const application = opts.starter ?? applicationId(root);
    const inspect = (value, isComplete) => {
        process.stdout.write(serializeReceipt(value));
        return isComplete ? 0 : 1;
    };
    if (opts.inspect === "inventory") {
        const registry = opts.registry ? readRegistry(path.resolve(opts.registry)) : discover(root, parser);
        const inventory = buildStaticInventory({ root, application, registry, parser, options: { benchmarks: true, skipHeavy: opts.skipHeavy } });
        return inspect(inventory, inventory.complete);
    }
    if (opts.inspect === "snapshot") {
        const snapshot = captureTree({ root, application, parser });
        return inspect(snapshot, snapshot.warnings.length === 0);
    }
    if (opts.inspect) {
        const tree = snapshotTree({ root, application });
        if (opts.inspect === "diff") return inspect(diffSnapshots({ baseline: baselinePath, candidate: tree }), true);
        const resources = captureResources({ root, tree, formatsFile: opts.formats });
        return inspect(resources, resources.inaccessible.length === 0);
    }
    return answerWith(opts, await affected({ opts, root, application, parser, receiptFile, baselinePath }));
}

function answerWith({ json }, { answer, text }) {
    const exitCode = EXIT_CODES[answer.outcome];
    if (json) process.stdout.write(serializeReceipt({ schema: ANSWER_SCHEMA, exitCode, error: null, plan: null, execution: null, ...answer }));
    else (exitCode === 0 || answer.plan ? process.stdout : process.stderr).write(text + "\n");
    return exitCode;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === SELF) {
    // A reader that went away (`| head`) gets nothing more; the exit code stays.
    process.stdout.on("error", () => {});
    let opts = { json: process.argv.includes("--json") };
    try {
        opts = parseCliArgs(process.argv.slice(2));
        process.exitCode = await main(opts);
    } catch (err) {
        const outcome = err instanceof UsageError ? "usage" : "incomplete";
        process.exitCode = answerWith(opts, { answer: { outcome, error: err.message }, text: "selftest-exec: " + err.message });
    }
}
