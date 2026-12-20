#!/usr/bin/env node
// @DOC Boot-free namespace-scan gate: runs the real namespace-scan and the boot gate's verdict through a small ß stub, and names every violation as file:line.
// @gate-scope tree: the rule concerns the whole composition, so offline-gates.mjs --framework runs this on the root, application included.
//
// Nothing here restates the rule. The scan (@system-modules/namespace-scan/run/scan.mjs) and the
// verdict (fun/gateVerdict.mjs) are the files the admin boot gate (module@admin.mjs, bootstep 120)
// runs, imported from this framework checkout, so the two verdicts cannot drift. The stub supplies
// only what the scan reads: acorn, isArray, CWD, REPOSITORIES and the error/notice/log loggers.
// selftest@worker/offline-verdict in namespace-scan pins offline == boot on the deployed tree.
//
// Usage:
//   node @boilerplate/tooling/check-namespace-scan.mjs            # this project root
//   node @boilerplate/tooling/check-namespace-scan.mjs <root>...  # every ß.REPOSITORIES entry
//
// Exit codes, as the boot gate: 0 the verdict is ok, 109 anything else: degraded scan integrity,
// bare cross-module ß.run/fun/store/rpc.X consumers, an enforced dependency cycle, a thrown scan
// (no parser included) or a malformed report. Report-only, printed and never gating: latent service-factory
// cycles with the edges inside each group, ingress declared through an alias (ctx.ingress, self.ingress: a
// real edge, listed so a hidden one is visible) and unvetted ingress (a non-literal target, or a module not in the tree).

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadParser } from "./import-specifiers.mjs";

const SELF = fs.realpathSync(fileURLToPath(import.meta.url));
const MODULE = path.join(path.dirname(SELF), "../../@system-modules/namespace-scan");

const write = (stream) => (...args) => stream.write(args.map(String).join(" ") + "\n");
// Diagnostics read the report's lists, which gateVerdict does not validate; a malformed one is skipped.
const list = (value) => (Array.isArray(value) ? value : []);

// The edges of one enforced cycle group, each at its source line. Bare consumers are edges in the
// enforced graph too, so they are listed beside ingress and getModuleContext sites.
function cycleSites(report, group) {
    const members = new Set(group);
    const inGroup = (e) => members.has(e.owner) && members.has(e.target);
    return [
        ...list(report.ingressSiteList)
            .filter(inGroup)
            .map((e) => e.file + ":" + e.line + " " + e.owner + " -> " + e.target + " (" + (e.via ?? "this") + ".ingress)"),
        ...list(report.kernelEdgeList)
            .filter(inGroup)
            .map((e) => e.file + ":" + e.line + " " + e.owner + " -> " + e.target + " (getModuleContext)"),
        ...list(report.bareList)
            .filter(inGroup)
            .map((e) => e.file + ":" + e.line + " " + e.owner + " -> ß." + e.kind + "." + e.target + " (bare)"),
    ];
}

// The edges of one latent group: its enforced-graph sites and the service-factory uses that close it.
function latentSites(report, group) {
    const members = new Set(list(group));
    const inGroup = (e) => members.has(e.owner) && members.has(e.target);
    return [
        ...cycleSites(report, group),
        ...list(report.serviceFactoryEdgeList)
            .filter(inGroup)
            .map((e) => e.file + ":" + e.line + " " + e.owner + " -> " + e.target + " (ß." + e.factory + ")"),
    ];
}

// file:line detail under each verdict violation. Read failures have no line: the file is the site.
function details(report) {
    const out = [];
    for (const f of list(report.parseFailures)) out.push("  " + f + " unparseable");
    for (const f of list(report.readFailures)) out.push("  " + f + " unreadable");
    for (const b of list(report.bareList)) out.push("  " + b.file + ":" + b.line + " " + b.owner + " -> ß." + b.kind + "." + b.target + " (bare cross-module consumer)");
    for (const group of list(report.cycleGroups)) {
        out.push("  cycle { " + list(group).join(" <-> ") + " }:");
        for (const site of cycleSites(report, group)) out.push("    " + site);
    }
    return out;
}

export async function check(roots, parser) {
    const out = [];
    const err = [];
    globalThis["ß"] = {
        acorn: { parse: () => parser.parse },
        isArray: Array.isArray,
        CWD: process.cwd(),
        REPOSITORIES: roots,
        error: write(process.stderr),
        notice: write(process.stdout),
        log: write(process.stdout),
    };
    let report;
    let verdict;
    try {
        const { default: scan } = await import(pathToFileURL(path.join(MODULE, "run/scan.mjs")).href);
        const { default: gateVerdict } = await import(pathToFileURL(path.join(MODULE, "fun/gateVerdict.mjs")).href);
        report = await scan({ quiet: true, repositories: roots });
        // The boot gate catches a throwing verdict and fails closed on it; here it is named.
        try { verdict = gateVerdict(report); } catch (e) { err.push("gate verdict threw: " + (e?.message ?? e)); }
    } catch (e) {
        err.push("namespace-scan threw: " + (e?.stack ?? e));
        out.push("namespace-scan FAILED (the scan could not run — this is not a pass)");
        return { code: 109, out, err };
    }
    try {
        const latent = list(report?.latentCycleGroups);
        if (latent.length) out.push("report-only: latent service-factory cycles " + latent.map((g) => "{ " + list(g).join(" <-> ") + " }").join(", "));
        for (const group of latent) out.push(...latentSites(report, group).map((site) => "    " + site));
        for (const e of list(report?.ingressSiteList).filter((e) => e.via && e.via !== "this"))
            out.push("report-only: aliased ingress " + e.file + ":" + e.line + " " + e.owner + " -> " + e.target + " (" + e.via + ".ingress)");
        for (const e of list(report?.unvettedIngressSiteList)) {
            const why = e.target ? "no such module" : "non-literal target";
            out.push("report-only: unvetted ingress " + e.file + ":" + e.line + " " + e.owner + " -> " + (e.target ?? "?") + " (" + e.via + ".ingress, " + why + ")");
        }
    } catch (e) {
        err.push("report-only diagnostics unavailable: " + (e?.message ?? e));
    }
    if (verdict?.ok === true) {
        const files = report.parsedFiles + "/" + report.discoveredFiles + " files parsed";
        out.push("namespace-scan OK (" + report.modules + " modules; " + files + "; " + report.integrity.status + "; 0 bare consumers; 0 in cycles)");
        return { code: 0, out, err };
    }
    for (const v of verdict?.violations?.length ? verdict.violations : ["gate verdict unavailable"]) out.push("violation: " + v);
    // The exit status is the verdict's: a diagnostic that still throws costs its detail lines, never the 109.
    try {
        if (report && typeof report === "object") out.push(...details(report));
    } catch (e) {
        err.push("violation details unavailable: " + (e?.message ?? e));
    }
    out.push("namespace-scan FAILED (exit 109, as the admin boot gate)");
    return { code: 109, out, err };
}

// Same entry-point test as check-module-names.mjs: argv[1] keeps the typed path while the ESM main
// entry is a realpath, so an uplinked @boilerplate would otherwise skip the CLI body and pass silently.
function isEntryPoint() {
    const invoked = process.argv[1];
    if (typeof invoked !== "string" || invoked === "") return false;
    try {
        return SELF === fs.realpathSync(path.resolve(invoked));
    } catch {
        return false;
    }
}

if (isEntryPoint()) {
    let parser;
    try {
        parser = loadParser();
    } catch (e) {
        process.stderr.write("no acorn parser: " + (e?.message ?? e) + "\nnamespace-scan FAILED (the scan could not run — this is not a pass)\n");
        process.exit(109);
    }
    if (parser === null) {
        const child = spawnSync(process.execPath, ["--expose-internals", ...process.execArgv, ...process.argv.slice(1)], { stdio: "inherit" });
        process.exit(child.status ?? 109);
    }
    const args = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
    const { code, out, err } = await check(args.length > 0 ? args.map((a) => path.resolve(a)) : [process.cwd()], parser);
    for (const line of err) process.stderr.write(line + "\n");
    for (const line of out) process.stdout.write(line + "\n");
    process.exit(code);
}
