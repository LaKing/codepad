// @DOC What a quick deploy restarts: the last line of its plan (noop, scoped waves, full or refused), and the proof that a changed file differs in comments only.
//
// quick-plan.mjs calls both. quick-plan.sh quick_plan_store reads the line on the host under the deployment lock and takes
// every line it does not recognise, and every plan that went stale meanwhile, as full. A finding that could leave a
// running thread on old code is therefore a reason for full here, never a remark beside a scoped answer.
import crypto from "node:crypto";
import { FRONTEND_DIR } from "./reload-targeting.mjs";

const POSITION = new Set(["start", "end", "loc", "range"]);
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");

function tree(parser, source) {
    const ast = parser.parse(source, { ecmaVersion: "latest", sourceType: "module", allowHashBang: true, allowAwaitOutsideFunction: true, allowReturnOutsideFunction: true });
    return JSON.stringify(ast, (key, value) => (POSITION.has(key) ? undefined : typeof value === "bigint" ? String(value) : value));
}

// True when the deployed and the candidate bytes of a changed .mjs file give one syntax tree, and both are the receipted
// bytes. A Vue directory is never proven: the builder hashes its source text, so a comment rebuilds it.
export function commentsOnly({ parser, name, deployed, candidate, deployedSha, candidateSha }) {
    if (!name.endsWith(".mjs") || FRONTEND_DIR.test(name.split("/")[2] ?? "") || deployed === undefined) return false;
    if (sha256(deployed) !== deployedSha || sha256(candidate) !== candidateSha) return false;
    try {
        return tree(parser, deployed.toString("utf8")) === tree(parser, candidate.toString("utf8"));
    } catch {
        return false;
    }
}

// changes: the paths that are not proven comments-only. rows: the planner's answer by path. contract: rollout()'s result,
// or null with contractError. unknown: the reasons that make every line of the plan unknown.
export function decide({ unknown, changes, rows, contract, contractError }) {
    if (contract?.action === "refuse") return "restart refused: " + contract.refusals.length + " contract refusal(s); this change needs the full release";
    const reasons = [...unknown];
    for (const { name, kind } of changes) {
        const row = rows.get(name);
        const why = row?.error ?? row?.full ?? null;
        if (why !== null) reasons.push(name + ": " + why);
        // A path no thread loads (documentation, tooling/) leaves nothing behind; any other removed file may still be running.
        else if (kind === "D" && row?.threads.length !== 0) reasons.push("removed " + name + ": the deployed loaders are not evaluated");
        else if (!row && unknown.length === 0) reasons.push(name + ": not planned");
    }
    if (contract === null) reasons.push(contractError);
    else if (contract.action === "coordinated")
        for (const g of contract.groups) reasons.push("coordinated: " + g.threads.join(",") + " must not serve mixed versions (" + g.ids.join(", ") + ")");
    else if (!["none", "mixed-wave"].includes(contract.action)) reasons.push(...(contract.reasons.length > 0 ? contract.reasons : ["rollout " + contract.action]));
    const distinct = [...new Set(reasons)];
    if (distinct.length > 0) return "restart full: " + distinct.slice(0, 3).join("; ") + (distinct.length > 3 ? " [+" + (distinct.length - 3) + " more]" : "");
    if (contract.waves.length === 0) return "restart noop: no thread has changed code to load";
    return "restart scoped: " + contract.waves.map((wave, i) => "wave " + (i + 1) + " " + wave.join(",")).join("; ");
}

// The manual threads (an HMR session) that load a changed file: no restart of a plan reaches them, so the plan names them.
export function manualThreads(registry, rows) {
    const named = new Set([...rows.values()].flatMap((row) => row.threads ?? []));
    return [...named].filter((t) => registry.threads[t]?.lifecycle === "manual").sort();
}
