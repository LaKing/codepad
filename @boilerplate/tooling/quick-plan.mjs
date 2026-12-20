#!/usr/bin/env node
// @DOC Plan of a quick deploy: the change set against the deployed receipt, the threads the reload planner names, and in its last line what the deploy restarts; it reads, prints and writes nothing.
//
// Usage: node --expose-internals @boilerplate/tooling/quick-plan.mjs --root <source> --candidate <receipt> --evidence <file>
//
// quick-deploy.sh (quick-plan.sh quick_plan_advise) runs it before its first mutation: <receipt> is the output of
// release-image.mjs describe, <file> the host's read-only evidence (bp_quick_evidence). Both arrive as /dev/fd pipes,
// so the parser comes from --expose-internals and never from a re-exec, which would lose them. The host executes the
// last line (quick-plan-decision.mjs). A path line prints a host only where the planner's inputs equal the candidate
// receipt before and after it ran and the file's imports resolve (quick-plan-evidence.mjs); everywhere else it reads
// unknown and shows the planner's answer as information. A file's own unresolved import does not change the last line:
// a restarted thread is a new process and loads it again. Any throw prints a full restart as the last line, exit 0.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { plan as reloadPlan } from "./reload-plan.mjs";
import { createHosting } from "./reload-hosting.mjs";
import { loadParser } from "./import-specifiers.mjs";
import { codePointCompare, same } from "./release-receipt.mjs";
import { quickVerdict } from "./release-quick.mjs";
import { importIssue, inputMismatch, receiptView } from "./quick-plan-evidence.mjs";
import { commentsOnly, decide, manualThreads } from "./quick-plan-decision.mjs";
import { summarizePlan } from "./quick-plan-summary.mjs";
import { formatRollout, rollout } from "./contract-plan.mjs";
import { parseFormats } from "./format-evidence.mjs";

const HEAD = "quick-plan 3 (the last line is what this deploy restarts; a contract refusal stops it)";
const HOSTING = "hosting: threads the reload planner says load each path, its importers included; unknown where an import cannot be proven";
const QUIET = "none (comments or formatting only: the deployed and the candidate file give the same syntax tree)";
const RECORDS = ["activation-pending", "activation-failed"];

const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const short = (value) => (/^[0-9a-f]{64}$/.test(value) ? value.slice(0, 12) : value);

// The five lines bp_quick_evidence prints (quick-plan.sh), the fifth the live database formats, then one line per
// changed .mjs file with its deployed bytes.
function parseEvidence(text) {
    const [head, base, registryLine, receiptLine, formatsLine, ...byteLines] = text.split("\n");
    const baseline = /^baseline (current-receipt=\S+ activation-pending=\S+ activation-failed=\S+)$/.exec(base ?? "");
    if (head !== "quick-evidence 2" || !baseline || !/^receipt (none|[A-Za-z0-9+/=]+)$/.test(receiptLine ?? "") || !formatsLine?.startsWith("formats "))
        throw new Error("host evidence unreadable");
    const formats = formatsLine.slice(8);
    let registry = null;
    if (registryLine?.startsWith("registry {")) {
        try {
            registry = JSON.parse(registryLine.slice("registry ".length));
        } catch {
            registry = null;
        }
    }
    if (typeof registry?.threads !== "object" || registry?.threads === null) registry = null;
    const bytes = byteLines.map((line) => /^bytes ([A-Za-z0-9+/=]*) (.+)$/.exec(line)).filter(Boolean);
    return {
        bytes: new Map(bytes.map(([, encoded, name]) => [name, Buffer.from(encoded, "base64")])),
        baseline: Object.fromEntries(baseline[1].split(" ").map((word) => word.split("="))),
        registry,
        receipt: receiptLine === "receipt none" ? null : Buffer.from(receiptLine.slice("receipt ".length), "base64"),
        formats: parseFormats(formats.startsWith("unavailable") ? formats : Buffer.from(formats, "base64").toString("utf8")),
    };
}

function changeSet(now, before) {
    const names = [...new Set([...Object.keys(now), ...Object.keys(before)])].sort(codePointCompare);
    const own = (map, name) => (Object.hasOwn(map, name) ? map[name] : undefined);
    return names
        .map((name) => ({ name, kind: own(before, name) === undefined ? "A" : own(now, name) === undefined ? "D" : same(own(now, name), own(before, name)) ? null : "M" }))
        .filter((change) => change.kind !== null);
}

// Planner rows by path, and the planner reasons no single path owns (reader discovery incomplete, …). On an argument
// error plan() returns before it collects those, so it runs again over the arguments that did not fail.
function planRows(planner, registry, root, paths, parser, readdir, hosting) {
    const result = planner({ registry, roots: [root], paths, parser, readdir, hosting });
    const rows = new Map(result.args.map((row) => [row.arg, row]));
    const owned = new Set(result.args.filter((row) => row.full).map((row) => row.arg + ": " + row.full));
    let reasons = result.reasons ?? [];
    if (result.action === "error")
        reasons = planner({ registry, roots: [root], paths: result.args.filter((row) => !row.error).map((row) => row.arg), parser, readdir, hosting }).reasons ?? [];
    return { rows, wide: reasons.filter((reason) => !owned.has(reason)) };
}

// Adds the plan's lines to lines and returns the last one, the decision. If summaryOut is provided, fills it with concise lines.
function body({ root, candidate, evidence }, planner, parser, lines, summaryOut = null) {
    const receipt = JSON.parse(candidate.toString("utf8"));
    const candidateFiles = receipt.files;
    if (typeof candidateFiles !== "object" || candidateFiles === null) throw new Error("candidate receipt has no files map");
    const host = parseEvidence(evidence);
    if (host.receipt === null) {
        lines.push(
            "candidate receipt " + short(sha256(candidate)),
            "baseline none: no current-receipt.json on the host; " + Object.keys(candidateFiles).length + " candidate files; hosting unknown",
            "rollout unknown: no deployed receipt to compare",
        );
        const decision = "restart refused: no current-receipt.json on the host; this deploy needs the full release";
        if (summaryOut) summaryOut.push(...summarizePlan({ noReceipt: true, decision }));
        return decision;
    }
    const previous = JSON.parse(host.receipt.toString("utf8"));
    const deployedFiles = previous.files ?? {};
    lines.push(
        "candidate receipt " + short(sha256(candidate)) + "; baseline current-receipt.json " + short(sha256(host.receipt)) + " (" + Object.keys(deployedFiles).length + " files)",
        HOSTING,
    );
    const all = [];
    if (sha256(host.receipt) !== host.baseline["current-receipt"]) all.push("the deployed receipt changed while it was read");
    for (const name of RECORDS) if (host.baseline[name] !== "none") all.push("the host holds code that is not activated (" + name + ".json " + short(host.baseline[name]) + ")");
    if (host.registry === null) all.push("thread registry unavailable");
    if (parser === null) all.push("no JavaScript parser (run node with --expose-internals)");
    const changes = changeSet(candidateFiles, deployedFiles);
    if (changes.length === 0 && all.length === 0 && quickVerdict(receipt, previous).blockers.length === 0) {
        lines.push("changes: 0 added, 0 changed, 0 removed", "rollout none");
        const decision = "restart noop: no thread has changed code to load";
        if (summaryOut) summaryOut.push(...summarizePlan({ decision }));
        return decision;
    }
    const readdir = receiptView(root, candidateFiles);
    let hosting;
    let rows = new Map();
    const issues = new Map();
    const before = inputMismatch(root, candidateFiles, readdir);
    const quiet = new Set();
    if (before === null && parser !== null) {
        for (const { name, kind } of changes) {
            const [deployed, shas] = [host.bytes.get(name), { deployedSha: deployedFiles[name]?.sha256, candidateSha: candidateFiles[name]?.sha256 }];
            if (kind === "M" && deployed && commentsOnly({ parser, name, deployed, candidate: fs.readFileSync(path.join(root, name)), ...shas })) quiet.add(name);
        }
    }
    const loaded = changes.filter(({ name }) => !quiet.has(name));
    if (before !== null) all.push("planner input differs from the candidate receipt: " + before);
    else if (host.registry !== null && parser !== null && loaded.length > 0) {
        try {
            hosting = createHosting({ roots: [root], registry: host.registry, parser, readdir });
            const planned = planRows(
                planner,
                host.registry,
                root,
                loaded.map((change) => change.name),
                parser,
                readdir,
                hosting,
            );
            rows = planned.rows;
            for (const reason of planned.wide) all.push("planner: " + reason);
        } catch (error) {
            all.push("planner error: " + (error.code ?? error.message));
        }
        for (const change of loaded) {
            if (change.kind !== "D" && rows.get(change.name)?.threads)
                issues.set(
                    change.name,
                    importIssue(parser, change.name, () => fs.readFileSync(path.join(root, change.name), "utf8"), candidateFiles),
                );
        }
        const after = inputMismatch(root, candidateFiles, readdir);
        if (after !== null) all.push("planner input changed while planning: " + after);
    }
    for (const reason of all) lines.push("all lines unknown: " + reason);
    for (const { name, kind } of changes) {
        if (quiet.has(name)) {
            lines.push(kind + " " + name + " -> " + QUIET);
            continue;
        }
        const row = rows.get(name);
        const info = row?.threads ? "; planner names " + (row.threads.join(",") || "none") + " via " + row.why : "";
        let why;
        if (kind === "D") why = "removed; the deployed loaders are not evaluated";
        else if (all.length > 0) why = "all lines unknown";
        else if (!row) why = "not planned";
        else if (row.error || row.full) why = "planner: " + (row.error ?? row.full);
        else why = issues.get(name) ?? null;
        lines.push(kind + " " + name + " -> " + (why === null ? (row.threads.join(",") || "none") + " (" + row.why + ")" : "unknown (" + why + info + ")"));
    }
    const count = (kind) => changes.filter((change) => change.kind === kind).length;
    lines.push("changes: " + count("A") + " added, " + count("M") + " changed, " + count("D") + " removed");
    const guards = all.length > 0;
    const evidenced = { deployedFiles, candidateFiles, registry: host.registry, formats: host.formats };
    const { contract, contractError } = contractLines(
        { root, parser, changes: loaded, quiet: changes.filter((c) => quiet.has(c.name)), planner, readdir, hosting, guards, ...evidenced },
        lines,
    );
    const manual = host.registry === null ? [] : manualThreads(host.registry, rows);
    if (manual.length > 0) lines.push("not restarted: " + manual.join(",") + " (manual): if one runs, it keeps its earlier code until it is stopped and started");
    const blockers = quickVerdict({ ...receipt, files: candidateFiles }, { ...previous, files: deployedFiles }).blockers;
    const decision =
        blockers.length > 0 ? "restart refused: " + blockers.join("; ") + "; this deploy needs the full release" : decide({ unknown: all, changes: loaded, rows, contract, contractError });
    if (summaryOut) summaryOut.push(...summarizePlan({ changes: loaded, rows, contract, contractError, unknown: all, blockers, manual, decision }));
    return decision;
}

// The mixed-version rollout (contract-plan.mjs), printed and returned. Under a guard only a refusal stands: the gate in quick-deploy.sh
// decides the same 'contract refusal:' findings from the image, so this section never blocks anything by itself.
// A 'contract advisory refusal' needs the thread registry, which the gate lacks; it reads as full, never as refuse.
function contractLines({ guards, ...args }, lines) {
    const failed = (contractError) => (lines.push("rollout unknown: " + contractError), { contract: null, contractError });
    if (args.parser === null) return failed("no JavaScript parser");
    try {
        const contract = rollout(args);
        const text = formatRollout(contract);
        const action = text.findLast((line) => line.startsWith("rollout ") && !line.startsWith("rollout transition"));
        if (!guards || action.startsWith("rollout refuse")) lines.push(...text);
        else lines.push(...text.filter((line) => !line.startsWith("rollout ")), "rollout unknown: all lines unknown");
        return { contract };
    } catch (error) {
        return failed("contract plan error: " + (error.code ?? error.message));
    }
}

export function adviseWithSummary(inputs, { plan = reloadPlan, parser = loadParser() } = {}) {
    const lines = [HEAD];
    const summary = [];
    try {
        if (inputs.error) throw inputs.error;
        lines.push(body(inputs, plan, parser, lines, summary));
    } catch (error) {
        const why = "advisory plan unavailable: " + (error.code ?? error.message);
        lines.splice(1, lines.length, why, "restart full: " + why);
        summary.splice(0, summary.length, "plan: full restart — " + why);
    }
    return { text: lines.join("\n"), summary: summary.join("\n") };
}

export function advise(inputs, options = {}) {
    return adviseWithSummary(inputs, options).text;
}

const isEntryPoint = () => typeof process.argv[1] === "string" && fs.realpathSync(fileURLToPath(import.meta.url)) === fs.realpathSync(path.resolve(process.argv[1]));

if (isEntryPoint()) {
    const { values } = parseArgs({ options: { root: { type: "string" }, candidate: { type: "string" }, evidence: { type: "string" }, "with-summary": { type: "boolean" } } });
    if (!values.root || !values.candidate || !values.evidence) {
        process.stderr.write("usage: quick-plan.mjs --root <source> --candidate <receipt> --evidence <file> [--with-summary]\n");
        process.exit(2);
    }
    let inputs;
    try {
        inputs = { root: path.resolve(values.root), candidate: fs.readFileSync(values.candidate), evidence: fs.readFileSync(values.evidence, "utf8") };
    } catch (error) {
        inputs = { error };
    }
    if (values["with-summary"]) {
        const { text, summary } = adviseWithSummary(inputs);
        process.stdout.write("summary-b64 " + Buffer.from(summary, "utf8").toString("base64") + "\n" + text + "\n");
    } else {
        process.stdout.write(advise(inputs) + "\n");
    }
}
