#!/usr/bin/env node
// @DOC Compares observed selftest dependencies with the static selection: the largest expansions and their causes, the calls that belong to no test, the open edges and why they stay open, and the dispatch targets that need a contract at their source.
//
// Usage: node @boilerplate/tooling/selftest-observation-report.mjs --observation=FILE [--baseline=FILE] [--root=DIR]
// Prints one JSON document. Exit codes: 0 printed, 2 the input could not be read or the tree has no parser.
//
// The stable interface is the public selftest-code-impact/v1 document: paths, reason codes, fallbacks, uncertainties. Where an open
// edge is in its file is no part of it. siteDetail() takes that from the graph when the graph has it, and else `missingCoverage`
// says so: a report without site detail never reads as one without open dependencies. Guide:
// @boilerplate/documentation/selftest-observation.md, "Static against runtime".
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { reaches } from "./format-sources.mjs";
import { loadParser } from "./import-specifiers.mjs";
import { codePointCompare } from "./release-receipt.mjs";
import { diffSnapshots, snapshotTree } from "./selftest-diff.mjs";
import { buildCodeGraph } from "./selftest-graph.mjs";
import { computeCodeImpact } from "./selftest-impact.mjs";
import { applicationId, buildStaticInventory, discoverThreadRegistry } from "./selftest-inventory.mjs";
import { compareObservations, isFile } from "./selftest-observation-compare.mjs";
import { readObservations } from "./selftest-observation.mjs";

const SEED_LIMIT = 10; // of each kind; one impact computation walks the whole graph
const isText = (...values) => values.every((value) => typeof value === "string");

// What the graph can say about single places: { openEdges, inScope, hasStaticEdge, missing }. Each part is null when the graph
// does not give it in the known form. An empty list is not taken as an answer: it cannot be told from a graph that lost its list.
export function siteDetail(graph) {
    const missing = [];
    const lacks = (detail, reason) => {
        missing.push({ detail, reason });
        return null;
    };
    const sites = graph?.openEdges;
    const index = graph?.inv?.index;
    const reverse = graph?.reverse;
    const edges = reverse instanceof Map && reverse.size > 0 && [...reverse.values()].every((list) => Array.isArray(list) && list.every((edge) => isText(edge?.from)));
    const known =
        Array.isArray(sites) &&
        sites.length > 0 &&
        sites.every((site) => isText(site?.file, site?.scope, site?.reason) && Number.isInteger(site.line)) &&
        index?.assigners instanceof Map;
    return {
        openEdges: known
            ? sites.map(({ file, scope, reason, line }) => ({ file, scope, reason, line }))
            : lacks("open-edge-sites", "the static graph gives no list of open edges with file, line, scope and reason; which of them stay open is unknown"),
        inScope: known ? (scope, file) => reaches(scope, file, index) : null,
        hasStaticEdge: edges
            ? (from, to) => (reverse.get(to) ?? []).some((edge) => edge.from === from)
            : lacks("static-edges", "the static graph gives no reverse edges as lists with a text `from`; whether it has an observed call is unknown"),
        missing,
    };
}

// The files that were called most, by the tests and by nobody, so that the report holds the expansions of code that really runs.
function seedsOf(edges) {
    const counts = new Map();
    for (const { target, count } of edges) if (isFile(target)) counts.set(target, (counts.get(target) ?? 0) + count);
    return [...counts]
        .sort(([a, x], [b, y]) => y - x || codePointCompare(a, b))
        .slice(0, SEED_LIMIT)
        .map(([target]) => target);
}

// The static side of the comparison, from the tree that the run executed. The analyzer is used through its public answer; a
// result that it cannot give is a missing impact and does not end the report.
function staticSide({ root, parser, baseline, seeds }) {
    const registry = discoverThreadRegistry({ root, parser, dev: true });
    const inventory = buildStaticInventory({ root, registry, parser });
    const graph = buildCodeGraph({ root, parser, registry });
    const candidate = snapshotTree({ root, application: applicationId(root) });
    const impactOf = (seed) => {
        try {
            return computeCodeImpact({ diff: { conservativeScope: "bounded", changes: [{ kind: "modified", path: seed }] }, inventory, candidateGraph: graph });
        } catch {
            return null;
        }
    };
    return {
        detail: siteDetail(graph),
        impacts: seeds.filter((seed) => Object.hasOwn(candidate.files, seed)).map((seed) => ({ seed, impact: impactOf(seed) })),
        uncertainties: diffSnapshots({ baseline, candidate }).uncertainties,
    };
}

function fail(message) {
    process.stderr.write("selftest-observation-report: " + message + "\n");
    process.exit(2);
}

function main() {
    const option = (name) => process.argv.find((arg) => arg.startsWith("--" + name + "="))?.slice(name.length + 3);
    const file = option("observation");
    if (!file) fail("usage: selftest-observation-report.mjs --observation=FILE [--baseline=FILE] [--root=DIR]");
    const parser = loadParser();
    if (parser === null) {
        if (process.execArgv.includes("--expose-internals")) fail("this Node.js has no parser to read the tree with");
        process.exit(spawnSync(process.execPath, ["--expose-internals", ...process.argv.slice(1)], { stdio: "inherit" }).status ?? 2);
    }
    let text;
    try {
        text = fs.readFileSync(file, "utf8");
    } catch (error) {
        fail("the observation could not be read: " + error.code);
    }
    const { final, reason, records, unattributed } = readObservations(text);
    const seeds = [...new Set([...seedsOf(records.flatMap(({ edges }) => edges)), ...seedsOf(unattributed)])];
    const root = path.resolve(option("root") ?? ".");
    const report = compareObservations({ records, unattributed, ...staticSide({ root, parser, baseline: option("baseline") ?? null, seeds }) });
    fs.writeSync(1, JSON.stringify({ ...report, stream: { final, reason } }) + "\n");
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) main();
