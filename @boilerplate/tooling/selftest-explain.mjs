// @DOC The text form of a selftest plan and of its execution (selftest-plan.mjs, selftest-dispatch.mjs): why each module runs or is left out, each skip and fallback, and what the plan does not cover.

const ADD_SCOPE = "add the tests that need it with --extra, or use --full";

function changeLines({ change, missingServices, status }) {
    const lines = ["change: " + change.files + " file(s)" + (status === "empty" ? "; nothing to check, only the tree-wide guards run" : "")];
    if (change.documentationOnly) lines.push("only documentation changed: the tree-wide guards do not run, and a file that no test checks starts nothing");
    if (change.core) lines.push("core: changed. Every stored result is invalid; this starts no full run (--full runs everything)");
    if (change.uncovered.length) lines.push("not covered by the module rule, " + ADD_SCOPE + ":", ...change.uncovered.map((u) => "  - " + u.path + " (" + u.kind + ")"));
    if (change.data === null) lines.push("instance data (records, stored definitions): not compared, so this plan says nothing about it; " + ADD_SCOPE);
    else {
        const found = [...change.data.changes.map((c) => c.key + " " + c.change), ...change.data.uncertainties.map((u) => "[" + u.code + "] " + u.reason)];
        lines.push("instance data: " + (found.length ? "differs or is unknown, and selects no test; " + ADD_SCOPE + ":" : "equal in the two given snapshots"));
        lines.push(...found.map((text) => "  - " + text));
    }
    if (missingServices.length) lines.push("the keys of a missing service come from the source only; a run needs the service");
    return lines;
}

export function formatExplanation(plan) {
    const { summary, modules } = plan;
    const lines = ["selftest plan (" + plan.schema + ") for " + plan.application + ": " + plan.status];
    const counts = [summary.selected + " selected", summary.skipped + " skipped", summary.filteredOut + " filtered out", summary.notRequired + " not required"];
    lines.push(counts.join(", ") + ", of " + summary.registered + " registrations");
    const list = (title, items) => items.length && lines.push(title, ...items.map((text) => "  - " + text));
    const of = (decision) => Object.entries(modules).filter(([, m]) => m.decision === decision);
    const told = ([id, m]) => id + " (" + m.tests + " tests): " + m.reasons.join("; ");

    const missing = plan.missingServices.map((m) => m.thread + " is " + m.state);
    const unresolved = plan.unresolved.map((u) => u.thread + " " + u.key + " " + u.outcome + (u.gone ? ", no longer registered" : ""));
    const skipped = plan.skipped.map((s) => s.thread + " " + s.key + " [" + s.rule + "] " + s.reason);
    const isFull = plan.status === "full";
    list("incomplete:", plan.incompleteReasons);
    list("missing services:", missing);
    list(
        "full run, because:",
        plan.fallbacks.map((f) => "[" + f.code + "] " + f.reason),
    );
    lines.push(...changeLines(plan));
    // The reason of a full run is the same for each module and stands above.
    if (isFull)
        lines.push(
            "modules that run (" +
                of("run").length +
                "): " +
                of("run")
                    .map(([id]) => id)
                    .join(", "),
        );
    else list("modules that run:", of("run").map(told));
    list("modules of which single tests run:", of("part").map(told));
    list("modules left out by the filter:", of("filtered").map(told));
    list("modules left out, their stored result is valid:", of("valid").map(told));
    list("modules under check without a test to run:", of("no-tests").map(told));
    const outside = of("outside").map(([id]) => id);
    if (outside.length) lines.push("modules left out, neither they nor a direct dependency changed (" + outside.length + "): " + outside.join(", "));
    list("unresolved from the last attempt:", unresolved);
    if (!isFull) {
        const selected = plan.selected.map((s) => s.thread + " " + s.key + " [" + s.reasonCode + "]");
        list("selected tests:", selected);
    }
    list("skipped, never a pass:", skipped);
    return lines.join("\n");
}

// What a run says at its end. The result lines of the tests were printed as they arrived.
export function formatExecution({ outcome, error, passed, failed, interrupted, skipped, problems, unresolved }) {
    const counts = [passed + " passed", failed.length + " failed", interrupted.length + " without a valid outcome", skipped.length + " skipped"];
    const list = (title, items) => (items.length ? [title, ...items.map((i) => "  - " + i.thread + (i.key ? " " + i.key : "") + (i.reason ? ": " + i.reason : ""))] : []);
    return [
        "affected selftests: " + outcome + " (" + counts.join(", ") + ")" + (error ? ": " + error : ""),
        ...list("problems:", problems),
        ...list("failed:", failed),
        ...list("skipped by the test or the runner, not a pass:", skipped),
        ...list("unresolved, their modules run again next time:", unresolved),
    ].join("\n");
}
