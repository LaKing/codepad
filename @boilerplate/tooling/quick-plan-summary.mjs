// @DOC Builds a concise, human-readable summary of a quick-plan from its structured inputs, grouping unproven database formats by shared cause.
//
// Called by quick-plan.mjs when --with-summary is passed. Never alters the machine-readable plan text or its last decision line.

function groupUnprovenFormats(collections) {
    const unproven = (collections ?? []).filter((entry) => entry.verdict === "unproven");
    if (unproven.length === 0) return null;
    const byCause = new Map();
    for (const entry of unproven) {
        const raw = entry.via ?? "unknown cause";
        const key = raw.replace(/^(possibly )?changed via /, "");
        byCause.set(key, (byCause.get(key) ?? 0) + 1);
    }
    const sorted = [...byCause.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    const shown = sorted.slice(0, 3).map(([cause, count]) => count + " via " + cause);
    if (sorted.length > 3) shown.push("+" + (sorted.length - 3) + " more");
    return {
        count: unproven.length,
        text: unproven.length + " unproven db format(s) (" + shown.join(", ") + ")",
    };
}

function summarizeFullReasons({ unknown, changes, rows, contract, contractError }) {
    const parts = [];
    for (const reason of unknown.slice(0, 2)) parts.push(reason);
    if (unknown.length > 2) parts.push("+" + (unknown.length - 2) + " unknown reason(s)");

    const rowReasons = [];
    for (const { name, kind } of changes) {
        const row = rows.get(name);
        const why = row?.error ?? row?.full ?? null;
        if (why !== null) rowReasons.push(name + ": " + why);
        else if (kind === "D" && row?.threads.length !== 0) rowReasons.push("removed " + name);
        else if (!row && unknown.length === 0) rowReasons.push(name + ": not planned");
    }
    if (rowReasons.length > 0) {
        parts.push(...rowReasons.slice(0, 2));
        if (rowReasons.length > 2) parts.push("+" + (rowReasons.length - 2) + " more file reason(s)");
    }

    let hasUnprovenDb = false;
    if (contract === null) {
        if (contractError) parts.push(contractError);
    } else {
        const dbSummary = groupUnprovenFormats(contract.formats?.collections);
        if (dbSummary) {
            hasUnprovenDb = true;
            parts.push(dbSummary.text);
        }
        if (contract.action === "coordinated" && contract.groups.length > 0) {
            const threads = [...new Set(contract.groups.flatMap((g) => g.threads))].sort();
            parts.push(contract.groups.length + " coordinated contract group(s) (" + threads.join(",") + ")");
        } else if (!["none", "mixed-wave", "coordinated"].includes(contract.action)) {
            const other = (contract.reasons ?? []).filter((r) => !r.startsWith("scoped rollout unproven: db:"));
            if (other.length > 0) {
                parts.push(...other.slice(0, 2));
                if (other.length > 2) parts.push("+" + (other.length - 2) + " more");
            } else if (!dbSummary) {
                parts.push("rollout " + contract.action);
            }
        }
    }
    return { parts: [...new Set(parts)], hasUnprovenDb };
}

export function summarizePlan({ noReceipt = false, changes = [], rows = new Map(), contract = null, contractError = null, unknown = [], blockers = [], manual = [], decision = "" }) {
    const lines = [];
    if (noReceipt) {
        lines.push("plan: refused — no current-receipt.json on the host (needs full release)");
        return lines;
    }
    if (blockers.length > 0) {
        lines.push("plan: refused — " + blockers.join("; ") + " (needs full release)");
        return lines;
    }
    if (decision.startsWith("restart noop:")) {
        lines.push("plan: noop — no thread has changed code to load");
    } else if (decision.startsWith("restart scoped:")) {
        lines.push("plan: scoped — " + decision.slice("restart scoped: ".length));
    } else if (decision.startsWith("restart refused:")) {
        const count = contract?.refusals?.length ?? 0;
        lines.push("plan: refused — " + (count > 0 ? count + " contract refusal(s)" : decision.slice("restart refused: ".length)) + " (needs full release)");
        for (const refusal of (contract?.refusals ?? []).slice(0, 2)) lines.push("  refusal: " + refusal);
    } else if (decision.startsWith("restart full:")) {
        const { parts, hasUnprovenDb } = summarizeFullReasons({ unknown, changes, rows, contract, contractError });
        const reasonText = parts.length > 0 ? parts.join("; ") : decision.slice("restart full: ".length);
        lines.push("plan: full restart — " + reasonText);
        if (hasUnprovenDb) lines.push("WARNING: record compatibility is not proven, and a full restart does not prove it");
    } else {
        lines.push("plan: " + decision);
    }
    if ((contract?.advisory?.length ?? 0) > 0) {
        lines.push("WARNING: " + contract.advisory.length + " advisory contract refusal(s) (see log)");
    }
    if (manual.length > 0) {
        lines.push("note: manual thread(s) not restarted: " + manual.join(", "));
    }
    return lines;
}
