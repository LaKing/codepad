#!/usr/bin/env node
// @DOC Mixed-version rollout of a change set over the contract inventory: refuse, full restart, coordinated activation or a mixed-version wave, with the reasons and the wave order; also quick deploy's blocking contract gate.
//
// Usage: contract-plan.mjs inventory or gate with node --expose-internals. See documentation.md.
// The gate checks the shipped image before upload. Exit 1 refuses, 2 signals an error and 3 requests live database formats.
// See rollout-contracts.md and format-contracts.md. Only wave dependencies change between planner calls. Both use the same hosting index.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { plan as reloadPlan } from "./reload-plan.mjs";
import { loadParser } from "./import-specifiers.mjs";
import { inventory as receiptFiles } from "./release-receipt.mjs";
import { buildInventory, fingerprint, isCore, participant, SIDES } from "./contract-inventory.mjs";
import { pathSite } from "./contract-sites.mjs";
import { createReach } from "./contract-reach.mjs";
import { formatInventory, formatRollout } from "./contract-format.mjs";
import { cycles } from "./contract-graph.mjs";
import { formatsFor, missingText, needed, unprovenText } from "./format-plan.mjs";
import { parseFormats } from "./format-evidence.mjs";

const CODE = /\.(mjs|js|vue|json)$/;
const COLLECTION = /-(general|loaders|modules)$/;

export function changeSet(now, before) {
    const names = [...new Set([...Object.keys(now), ...Object.keys(before ?? {})])].sort();
    const own = (map, name) => (map && Object.hasOwn(map, name) ? map[name] : undefined);
    return names
        .map((name) => ({
            name,
            kind: own(before, name) === undefined ? "A" : own(now, name) === undefined ? "D" : own(now, name).sha256 === own(before, name).sha256 ? null : "M",
        }))
        .filter((change) => change.kind !== null);
}

// What gate and rollout share: affected contracts with changed sites, evidence, unattributed files, refusals.
// mark(site) adds the rollout's thread-based "possibly changed" reasons; the gate has no threads.
function analyse(inv, changes, deployedFiles, candidateFiles, mark = () => null) {
    const delta = new Set(changes.map((c) => c.name));
    const removed = changes.filter((c) => c.kind === "D").map((c) => c.name);
    const removedSites = removed.map(pathSite).filter(Boolean);
    const owned = new Set([...removedSites.map((s) => s.file)]);
    const contracts = [];
    for (const c of inv.contracts.values()) {
        const gone = removedSites.filter((s) => s.id === c.id);
        if (c.kind === "channel" && !c.sites.some((s) => s.side === "server") && gone.length === 0) continue;
        const paths = new Set(inv.transport(c.kind));
        for (const s of c.sites) for (const p of inv.closure(s.file)) paths.add(p);
        paths.forEach((p) => owned.add(p));
        contracts.push({ ...c, gone, paths, transportHit: inv.transport(c.kind).find((p) => delta.has(p)) });
    }
    const unattributed = changes
        .filter((c) => c.kind !== "D" && CODE.test(c.name) && COLLECTION.test(c.name.split("/")[0]) && participant(c.name) && !owned.has(c.name))
        .map((c) => c.name);
    const refusals = [];
    for (const c of contracts) {
        for (const s of c.sites) {
            const via = deployedFiles === null ? "no deployed receipt" : (c.transportHit ?? [...inv.closure(s.file)].find((p) => delta.has(p)) ?? mark(s, unattributed));
            s.changed = via ?? null;
        }
        const [author, consumer] = SIDES[c.kind];
        c.changedSides = new Set(c.transportHit ? [author, consumer] : c.sites.filter((s) => s.changed).map((s) => s.side));
        for (const s of c.gone) c.changedSides.add(s.side);
        c.affected = c.changedSides.size > 0;
        c.fingerprint = { deployed: deployedFiles ? fingerprint(c.paths, deployedFiles) : "none", candidate: fingerprint(c.paths, candidateFiles) };
        const tags = inv.compat.filter((t) => t.id === c.id);
        c.evidence = tags.filter((t) => t.from.includes(c.fingerprint.deployed)).map((t) => t.direction);
        c.stale = tags.filter((t) => !t.from.includes(c.fingerprint.deployed));
        const accepts = c.evidence.includes(consumer + "-first") || c.evidence.includes("any-order");
        if (!c.affected) continue;
        const present = c.sites.filter((s) => s.side === consumer);
        for (const s of c.sites.filter((x) => x.side === author && !x.optional && present.length === 0 && (c.kind === "rpc" || c.gone.length > 0)))
            refusals.push(c.id + ": " + author + " " + s.file + ":" + s.line + " has no " + consumer + " in the candidate");
        for (const e of inv.external.filter((t) => t.id === c.id && !accepts))
            refusals.push(c.id + ": required external clients (" + e.who + ", " + e.file + ":" + e.line + ") and no " + consumer + "-first or any-order evidence");
    }
    return { contracts, unattributed, refusals, removed, delta };
}

// The gate's mark: without threads every contract counts as possibly changed.
const anySite = (_site, unattributed) => (unattributed.length > 0 ? "unattributed " + unattributed[0] : null);

// quiet: changed files proven to differ in comments only (quick-plan-decision.mjs). They restart nothing, but a tag is a
// comment, so the gate counts them; their refusals are added here to keep the plan's answer the gate's.
export function rollout({ root, parser, changes, quiet = [], deployedFiles, candidateFiles, registry, planner = reloadPlan, formats, readdir, hosting }) {
    const inv = buildInventory({ root, parser, registry, readdir, hosting, cacheFile: process.env.BP_QUICK_CACHE });
    const gated = quiet.length > 0 ? analyse(inv, [...changes, ...quiet], deployedFiles, candidateFiles, anySite).refusals : [];
    const paths = changes.filter((c) => c.kind !== "D").map((c) => c.name);
    const first = registry && paths.length > 0
        ? planner({ registry, roots: [root], paths, parser, readdir, hosting: inv.hosting })
        : { action: "none", args: [], waves: [], tasks: [], reasons: [] };
    const rows = new Map((first.args ?? []).map((row) => [row.arg, row]));
    const { hostOf, threadsOf, changedOn, mark } = createReach({ inv, registry, rows });
    const base = analyse(inv, changes, deployedFiles, candidateFiles, registry ? mark : () => null);
    const restarted = new Set([...(first.waves ?? []).flat(), ...(first.tasks ?? []).filter((t) => t.state === "rerun").map((t) => t.thread)]);
    const [devMode, dbThreads] = [registry ? registry.dev === true : null, inv.dbThreads()];
    const db = formatsFor({ inv, root, parser, changes, deployedFiles, dev: devMode, formats, dbThreads, restarted: [...restarted], delta: base.delta });
    base.refusals.push(...gated.filter((r) => !base.refusals.includes(r)), ...(db.plan?.refusals ?? []));
    const result = { ...base, root, unresolved: [], reasons: [], groups: [], edges: [], includes: [], waves: [], tasks: [], clients: [], advisory: [], rows: first.args ?? [] };
    Object.assign(result, { formats: db.plan, formatsNeeded: needed(db.sources), formatsMissing: db.missing });
    result.unattributed = base.unattributed.map((p) => ({ path: p, threads: registry ? hostOf(p) : null }));
    const affected = base.contracts.filter((c) => c.affected);
    if (registry) affected.forEach((c) => c.sites.forEach(threadsOf));
    const kinds = new Set(affected.map((c) => c.kind));
    result.unresolved = inv.unresolved.filter((u) => base.delta.has(u.file) || kinds.has(u.kind) || base.unattributed.length > 0);
    if (!registry) return { ...result, action: base.refusals.length > 0 ? "refuse" : "unknown", reasons: ["thread registry unavailable"] };
    // A caller that names its thread (.rpc.<name>.<thread>) needs a handler loaded on that thread. The rule needs the
    // registry and the gate has none, so its finding is advisory: it asks for the full release and stops nothing.
    for (const c of affected.filter((x) => x.kind === "rpc")) {
        const handlers = c.sites.filter((s) => s.side === "handler").map(threadsOf);
        if (handlers.length === 0 || handlers.some((t) => t === null)) continue;
        for (const s of c.sites.filter((x) => x.side === "caller" && Object.hasOwn(registry.threads, x.target) && !x.optional))
            if (!handlers.some((t) => t.includes(s.target)))
                result.advisory.push(c.id + ": caller " + s.file + ":" + s.line + " targets thread " + s.target + ", which loads no handler");
    }
    const full = result.reasons;
    if (db.missing !== null) full.push(unprovenText("database formats", "live definitions unreadable (" + db.missing + ")"));
    full.push(...(db.plan?.unproven ?? []));
    if (result.advisory.length > 0) full.push(result.advisory.length + " advisory contract refusal(s), which the quick-deploy gate does not check");
    if (first.action === "full") full.push(...first.reasons);
    if (first.action === "error") full.push(...first.errors);
    for (const p of base.removed) if (CODE.test(p) && participant(p)) full.push("removed " + p + ": the deployed loaders and bytes are not evaluated");
    for (const u of result.unresolved) full.push("unresolved " + u.kind + " " + u.file + ":" + u.line + ": " + u.reason);
    // The dev server runs only when the deployment asks for it (@vue-modules/vite/run@builder/serve.mjs); unknown counts as running.
    const dev = registry.dev === true && registry.viteServe !== false && inv.builders.some((t) => (registry.threads[t].lifecycle || "service") === "service");
    const edges = new Map();
    const groups = [];
    for (const c of affected) {
        const [author, consumer] = SIDES[c.kind];
        const changed = c.sites.filter((s) => s.changed);
        for (const s of changed.filter((x) => isCore(x.file)))
            full.push(c.id + ": a changed participant runs on the master or in every thread's core (" + s.file + ":" + s.line + ")");
        for (const s of changed.filter((x) => threadsOf(x) === null)) full.push(c.id + ": the threads of " + s.file + " are unknown");
        if (dev && c.kind === "channel" && c.changedSides.has("client") && !c.evidence.some((e) => e === "client-first" || e === "any-order"))
            full.push(
                c.id + ": the Vite dev server serves the changed client from the synced tree before any restart; a stop before the sync (the full release) closes that window",
            );
        const order = c.evidence.find((e) => e.endsWith("-first") && c.changedSides.has(e.slice(0, -6)));
        if (c.changedSides.size < 2) c.verdict = "one side changed (" + [...c.changedSides].join() + "): every mixed state is the start or the end state";
        else if (c.evidence.includes("any-order")) c.verdict = "any-order evidence";
        else if (order) {
            const first = order.slice(0, -6);
            c.verdict = first + "-first evidence: " + first + " threads ready before the others restart";
            for (const s of changed.filter((x) => x.side !== first))
                for (const a of changedOn(s))
                    for (const x of changed.filter((y) => y.side === first)) for (const b of changedOn(x)) if (a !== b) edges.set(a, new Set([...(edges.get(a) ?? []), b]));
        } else {
            c.verdict = "both sides changed, no valid evidence: coordinated activation";
            groups.push({ threads: [...new Set(changed.flatMap(changedOn))].sort(), ids: [c.id], contract: c });
        }
        if (c.kind === "channel" && c.changedSides.has(author) && c.changedSides.has(consumer) && !c.evidence.some((e) => e === "server-first" || e === "any-order"))
            for (const s of c.sites.filter((x) => x.side === "client")) for (const b of inv.buildsOf(s.file.split("/")[2])) result.clients.push(b);
    }
    groups.push(...(db.plan?.groups ?? []));
    for (const [a, b] of db.plan?.edges ?? []) edges.set(a, new Set([...(edges.get(a) ?? []), b]));
    for (const g of cycles(edges)) groups.push({ threads: g, ids: ["ordering cycle"] });
    result.clients = [...new Set(result.clients)].sort();
    const extra = [];
    // Only a site whose closure changed adds threads (an unattributed file's threads restart already), and never one that
    // a rollout does not restart: a manual thread, or a task the planner deferred.
    const kept = (t) => registry.threads[t]?.lifecycle === "manual" || first.tasks?.some((k) => k.thread === t);
    for (const c of affected)
        for (const s of c.sites.filter((x) => x.changed && x.on === undefined && !isCore(x.file)))
            for (const t of changedOn(s).filter((x) => !restarted.has(x) && !kept(x) && !result.includes.some((i) => i.thread === x))) {
                result.includes.push({ thread: t, reason: "hosts a changed site of " + c.id + " via " + s.changed });
                extra.push(s.file);
            }
    const copy = {
        ...registry,
        threads: Object.fromEntries(
            Object.entries(registry.threads).map(([t, d]) => [t, { ...d, dependency: [...new Set([...[].concat(d.dependency ?? []), ...(edges.get(t) ?? [])])] }]),
        ),
    };
    const final =
        full.length === 0 && paths.length + extra.length > 0
            ? planner({ registry: copy, roots: [root], paths: [...new Set([...paths, ...extra])], parser, readdir, hosting: inv.hosting })
            : first;
    if (final.action === "full" && final !== first) full.push(...final.reasons);
    result.waves = final.waves ?? [];
    result.tasks = final.tasks ?? [];
    // A client site's serving thread is listed by siteThreads but restarts only when the planner says so (a build serves from the index).
    const now = new Set([...result.waves.flat(), ...result.tasks.filter((t) => t.state === "rerun").map((t) => t.thread)]);
    result.includes = result.includes.filter((i) => now.has(i.thread));
    result.edges = [...edges].flatMap(([a, bs]) => [...bs].map((b) => [a, b]));
    // Both sides changed on one restarted thread only: it takes both at once, and every other thread meets a start or end state.
    const single = (g) => g.contract !== undefined && g.threads.filter((t) => now.has(t)).length < 2;
    for (const g of groups.filter(single)) g.contract.verdict = "both sides changed on one restarted thread at most: no mixed state";
    result.groups = groups.filter((g) => g.threads.length > 0 && !single(g));
    const action = base.refusals.length > 0 ? "refuse" : full.length > 0 ? "full" : result.groups.length > 0 ? "coordinated" : result.waves.length > 0 ? "mixed-wave" : "none";
    return { ...result, action, dev };
}

// Refusals only, from the shipped image: no thread registry, so an unattributed change counts every contract as affected.
// formats undefined: the database part is not asked (needsFormats tells whether it must be); otherwise { evidence, reason }.
// With evidence only proven blocking classes refuse; an unknown format stays advisory (format-contracts.md, "The gate").
export function gate({ image, candidateFiles, deployedFiles, parser, formats, inv = buildInventory({ root: image, parser }) }) {
    const changes = changeSet(candidateFiles, deployedFiles ?? {});
    const refusals = analyse(inv, changes, deployedFiles, candidateFiles, anySite).refusals;
    if (formats === undefined) return refusals;
    const db = formatsFor({ inv, root: image, parser, changes, deployedFiles, formats, delta: new Set(changes.map((c) => c.name)) });
    return [...refusals, ...(db.missing !== null ? [missingText(db.missing)] : []), ...(db.plan?.refusals ?? [])];
}

// What makes the gate need the live format evidence: [] when no definition, seed or composition file can have changed.
export function needsFormats({ image, candidateFiles, deployedFiles, parser, inv = buildInventory({ root: image, parser }) }) {
    const changes = changeSet(candidateFiles, deployedFiles ?? {});
    return needed(formatsFor({ inv, root: image, parser, changes, deployedFiles }).sources);
}

const isEntryPoint = () => typeof process.argv[1] === "string" && fs.realpathSync(fileURLToPath(import.meta.url)) === fs.realpathSync(path.resolve(process.argv[1]));

if (isEntryPoint()) {
    const [verb, ...rest] = process.argv.slice(2);
    const opt = (name) => (rest.includes("--" + name) ? rest[rest.indexOf("--" + name) + 1] : undefined);
    const files = (file) => JSON.parse(fs.readFileSync(file, "utf8")).files;
    try {
        const parser = loadParser();
        if (parser === null) throw new Error("no JavaScript parser (run node with --expose-internals)");
        if (verb === "inventory") {
            const registry = opt("registry") ? JSON.parse(fs.readFileSync(opt("registry"), "utf8")) : null;
            const inv = buildInventory({ root: path.resolve(opt("root") ?? "."), parser, registry });
            process.stdout.write(formatInventory(inv, rest.includes("--json")) + "\n");
        } else if (verb === "gate" && opt("image") && opt("deployed")) {
            const image = path.resolve(opt("image"));
            const candidateFiles = opt("candidate") ? files(opt("candidate")) : receiptFiles(image);
            const deployedFiles = opt("deployed") === "missing" ? null : files(opt("deployed"));
            const formatsArg = opt("formats");
            if (deployedFiles && changeSet(candidateFiles, deployedFiles).length === 0) process.exit(0);
            const inv = buildInventory({ root: image, parser, cacheFile: process.env.BP_QUICK_CACHE, writeCache: true });
            const need = formatsArg === undefined ? needsFormats({ image, candidateFiles, deployedFiles, parser, inv }) : [];
            if (need.length > 0) {
                process.stdout.write("needs format evidence: " + need.slice(0, 5).join("; ") + (need.length > 5 ? "; and " + (need.length - 5) + " more" : "") + "\n");
                process.exit(3);
            }
            const formats = formatsArg === undefined ? undefined : parseFormats(formatsArg === "missing" ? "" : fs.readFileSync(formatsArg, "utf8"));
            const refusals = gate({ image, candidateFiles, deployedFiles, parser, formats, inv });
            for (const r of refusals) process.stdout.write("contract refusal: " + r + "\n");
            process.exit(refusals.length > 0 ? 1 : 0);
        } else
            throw new Error(
                "usage: contract-plan.mjs inventory [--root <dir>] [--registry <file>] [--json] | gate --image <dir> [--candidate <receipt>] --deployed <receipt|missing> [--formats <file|missing>]",
            );
    } catch (error) {
        process.stderr.write("contract-plan: " + error.message + "\n");
        process.exit(2);
    }
}

export { formatRollout };
