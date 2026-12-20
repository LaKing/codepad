// @DOC Text forms of the contract inventory and of a mixed-version rollout: the 'contract' and 'rollout' lines quick-plan.mjs prints.
//
// formatRollout() lines start with 'contract ' or 'rollout '; quick-plan.mjs prints them between the per-path lines
// and its last line, and test-quick-plan.mjs / test-contract-plan.mjs match these prefixes.
import { SIDES } from "./contract-inventory.mjs";

const where = (s) => s.file + ":" + s.line;

// What the contract's wire shape depends on: the sites' closures (request, reply, payload) and the kind's transport
// (serialization, error semantics). contract-plan.mjs analyse() fingerprints the same union.
const dependsOn = (inv, c) => ({ closure: [...new Set(c.sites.flatMap((s) => [...inv.closure(s.file)]))].sort(), transport: [...new Set(inv.transport(c.kind))].sort() });

export function formatInventory(inv, json = false) {
    const contracts = [...inv.contracts.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const row = (c) => ({
        id: c.id,
        sites: c.sites.map((s) => ({
            side: s.side,
            file: s.file,
            line: s.line,
            ...(s.target ? { target: s.target } : {}),
            ...(s.routing ? { routing: s.routing } : {}),
            threads: inv.siteThreads(s),
        })),
        dependsOn: dependsOn(inv, c),
    });
    if (json) return JSON.stringify({ contracts: contracts.map(row), unresolved: inv.unresolved, compat: inv.compat, external: inv.external, failures: inv.failures }, null, 4);
    const lines = [];
    for (const c of contracts) {
        lines.push(c.id);
        for (const s of c.sites) {
            const threads = inv.siteThreads(s);
            lines.push(
                "  " + s.side + " " + where(s) + (s.target ? " target=" + s.target : "") + (s.routing ? " " + s.routing : "") + (threads ? " threads=" + threads.join(",") : ""),
            );
        }
        const deps = dependsOn(inv, c);
        lines.push("  depends closure (" + deps.closure.length + "): " + deps.closure.join(" "));
        lines.push("  depends transport (" + deps.transport.length + "): " + deps.transport.join(" "));
    }
    for (const u of inv.unresolved) lines.push("unresolved " + u.kind + " " + where(u) + ": " + u.reason);
    for (const f of inv.failures) lines.push("failure " + f);
    lines.push("contracts " + contracts.length + ", unresolved " + inv.unresolved.length + ", failures " + inv.failures.length);
    return lines.join("\n");
}

function transitions(r) {
    const lines = [];
    // A loader reads its directory at boot; a reader that reads again later sees the synced bytes before its thread restarts.
    const readers = [...new Set(r.rows.flatMap((row) => (row.readers ?? []).map((x) => x.source.replace(r.root + "/", ""))))].sort();
    lines.push(
        "rollout transition sync: the files land before any restart; running threads keep the code they imported" +
            (readers.length > 0 ? "; readers that read again see the new files: " + readers.join(", ") : ""),
    );
    r.waves.forEach((wave, i) => lines.push("rollout transition wave " + (i + 1) + ": restart " + wave.join(", ") + "; each is ready before the next wave starts"));
    for (const [a, b] of r.edges) lines.push("rollout transition ready-before-peers: " + b + " is ready before " + a + " restarts");
    for (const g of r.groups)
        lines.push("rollout transition coordinated: " + g.threads.join(", ") + " must not serve mixed versions (" + g.ids.join(", ") + "): stop and start them together");
    for (const b of r.clients)
        lines.push(
            "rollout transition clients " +
                b +
                ": open tabs keep the old bundle until they reload; a removed channel or handler answers unknown_channel/unknown_handler, a changed payload reaches the server unchecked",
        );
    if (r.contracts.some((c) => c.affected && c.kind === "ipc"))
        lines.push("rollout transition ipc: an event sent to a thread while it restarts is lost; the sender sees no error");
    return lines;
}

const SPREAD = {
    program: "the new definition reaches each thread when that thread restarts",
    seeded: "the worker installs the seeded definition during its boot, locally; the other threads read it when they start",
    stored: "none: the stored definition wins and does not change",
};

// Database format lines (format-plan.mjs): per changed collection its fields, indexes, records, threads, sites and both moments.
function databaseLines(r) {
    const lines = [];
    if (r.formatsMissing) lines.push("database formats unread: " + r.formatsMissing + "; needed by " + r.formatsNeeded.slice(0, 5).join("; "));
    for (const c of r.formats?.collections ?? []) {
        if (c.classes.length === 0 && !c.seedLine) continue;
        lines.push("database " + c.row.database + "." + c.row.collection + " [" + (c.row.pattern ?? "?") + ", " + c.row.source + "]: " + c.via);
        for (const k of c.classes) lines.push("  field " + k.field + ": " + k.cls + " (" + k.kind + (k.downgraded ? ", downgraded: no stored record at plan time" : "") + ")");
        for (const i of c.row.indexes ?? []) lines.push("  index " + i.name + " " + JSON.stringify(i.key) + (i.unique ? " unique" : ""));
        lines.push("  records at plan time (estimate) " + (c.count ?? "unknown"));
        if (c.seedLine) lines.push("  " + c.seedLine);
        lines.push("  threads " + (c.threads ? c.threads.join(", ") + " (unchanged source: " + (c.unchanged.join(", ") || "none") + ")" : "unknown"));
        for (const s of c.sites ?? []) lines.push("  " + s.side + " " + s.file + ":" + s.line + (s.style ? " " + s.style : ""));
        lines.push("  moment definition-spread: " + SPREAD[c.spread]);
        lines.push(
            "  moment code-restart: " +
                (c.threads ? c.threads.join(", ") + " keep the old format until each restarts" : "the threads that read and write the collection are unknown"),
        );
        lines.push("  verdict " + c.verdict + (c.reason ? ": " + c.reason : ""));
    }
    for (const i of r.formats?.includes ?? []) lines.push("contract include " + i.thread + ": " + i.reason);
    return lines;
}

export function formatRollout(r) {
    const lines = [];
    for (const c of r.contracts.filter((x) => x.affected)) {
        const [author, consumer] = SIDES[c.kind];
        lines.push("contract " + c.id + ": changed " + [...c.changedSides].sort().join("+") + ", fingerprint " + c.fingerprint.deployed + " -> " + c.fingerprint.candidate);
        for (const s of c.sites) {
            const threads = s.threads ? " [" + s.threads.join(",") + "]" : "";
            lines.push("  " + s.side + " " + where(s) + threads + (s.changed ? " changed (" + s.changed + ")" : " unchanged (no file of its closure is in the change set)"));
        }
        for (const s of c.gone) lines.push("  " + s.side + " " + s.file + " removed");
        if (!c.sites.some((s) => s.side === author)) lines.push("  no " + author + " in the candidate");
        if (!c.sites.some((s) => s.side === consumer)) lines.push("  no " + consumer + " in the candidate");
        for (const t of c.stale)
            lines.push("  stale evidence " + t.file + ":" + t.line + ": from=" + t.from.join(",") + " does not name the deployed fingerprint " + c.fingerprint.deployed);
        if (c.verdict) lines.push("  " + c.verdict);
    }
    for (const u of r.unattributed)
        lines.push(
            "contract unattributed " +
                u.path +
                (u.threads ? " [" + u.threads.join(",") + "]" : "") +
                ": in no contract closure; the sites on its threads count as possibly changed",
        );
    lines.push(...databaseLines(r));
    for (const i of r.includes) lines.push("contract include " + i.thread + ": " + i.reason);
    for (const x of r.refusals) lines.push("contract refusal: " + x);
    for (const x of r.advisory ?? []) lines.push("contract advisory refusal (the gate does not check it; the quick deploy does not stop): " + x);
    if (r.action === "refuse") {
        for (const x of r.reasons) lines.push("contract also full: " + x);
        lines.push("rollout refuse: " + r.refusals.length + " contract refusal(s); quick deploy stops, use the full release");
    } else lines.push("rollout " + r.action + (r.reasons.length > 0 ? ": " + r.reasons.join("; ") : ""));
    if (r.action === "mixed-wave" || r.action === "coordinated") lines.push(...transitions(r));
    return lines;
}
