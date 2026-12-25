#!/usr/bin/env node
// @DOC Boot-free check that every UI channel handler and Fox action has an assistant path (a declared command or an @parity route) or a declared exception, against a shrink-only allow-list.
//
// A site (aid-parity-sites.mjs) is a handler registration in a *.channel/*.mjs file or a Fox seed's onAction. It is
// covered when it invokes a declared command (@boilerplate-loaders/commands), or carries an annotation:
//   // @parity aid:<module>.<aid>:<op>     the aid operation that does the same thing (aid and literal op checked)
//   // @parity crud:<db>.<col>             plain database-write CRUD on that collection
//   // @parity ui-only: <reason>           a channel handler with no assistant counterpart, and why
//   // @parity fox-only: <reason>          a Fox action with no assistant counterpart, and why
// A channel annotation sits in the comment block directly above the registration; a Fox one in any comment of the
// seed or its sidecar. A malformed annotation, an unknown aid or operation, or an exception of the wrong kind fails
// even where the site is allow-listed.
//
// An uncovered site needs an allow-list entry "<file> <registrar>.<handler>" ("<file> R[]" computed, "<file>
// R(escaped)" handed out, "<file> onAction" or "<file> onAction(unresolved)" for Fox), one line per site. Entries
// name the handler, not file:line, so an edit above a site keeps its entry.
//
// Composition-aware staleness, as in check-raw-driver-access.mjs: while a collection framework-collections.txt names
// is absent from the root (an application composed without it), an entry under it is not judged stale, only listed.
//
// An application's own uncovered sites: aid-parity.allow.txt at the root (application-allow-lists.mjs), with its own
// CEILING and CENSUS lines. The framework list below names framework sites only.
//
// Usage:
//   node @boilerplate/tooling/check-aid-parity.mjs              # this project root
//   node @boilerplate/tooling/check-aid-parity.mjs --list       # every uncovered site in allow-list form
//   node @boilerplate/tooling/check-aid-parity.mjs --inventory  # the parity inventory: every site and its coverage
//
// Exit codes: 0 clean (--list and --inventory: printed), 1 an uncovered site outside the allow-list, a bad
// annotation, an entry outside the census, a stale entry or a count off CEILING, 2 the tree could not be vetted.

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadParser } from "./import-specifiers.mjs";
import { censusDigest, readAllowList } from "./allow-list-ratchet.mjs";
import { findSites } from "./aid-parity-sites.mjs";
import { applyApplicationLists, exitIfUnreadable, pathOwner, readApplicationLists } from "./application-allow-lists.mjs";
import { readFrameworkCollections } from "./module-dirs-allow.mjs";

const SELF = fs.realpathSync(fileURLToPath(import.meta.url));
const ALLOW_FILE = path.join(path.dirname(SELF), "check-aid-parity.allow.txt");

// The ratchet, as in check-raw-driver-access.mjs. CEILING: the allow-list holds exactly this many entries; covering
// a site removes its entry and lowers CEILING. CENSUS: the first 12 hex digits of the SHA-256 of every entry of the
// census frozen on 2026-12-23, so an uncovered site cannot be swapped for a new one at equal count. Neither is ever
// extended; covering a site removes its digest too.
export const CEILING = 151;
export const CENSUS = [
    "13c0a9de4c6f",
    "e957f60eb8aa",
    "219ec91f7197",
    "de0bef1536f1",
    "ba8e7b5e389f",
    "0a7b43f2b88d",
    "646360b646b1",
    "bfb005a6d804",
    "6d2898e135cc",
    "2964970b36bf",
    "fd31497c82d8",
    "7166ac5510b2",
    "ccfc96c2f4cf",
    "8d94e048c278",
    "8a15ce4745f5",
    "9bc7a8976c59",
    "68c5b4e6dfe1",
    "dcc6be86c6cf",
    "c9c6fbf3fd75",
    "ceba69a739a8",
    "0378b751b7d0",
    "8f4f8874f99f",
    "213fedae698a",
    "7c2fa8a17d37",
    "35257330fe1d",
    "91054b34d6e0",
    "99348813824d",
    "3c80c575a70d",
    "8dcd5e3ba88a",
    "b0b215c583d2",
    "38dc68bf8bb8",
    "c14efb05c4fc",
    "92a8c3297ab9",
    "736ea0938285",
    "6c0dc9f14ade",
    "3743070b654d",
    "062b63482dc8",
    "c773bd282376",
    "5e2166351973",
    "a5cd98309256",
    "39e2ee79a483",
    "aca5a94a1f93",
    "aca5a94a1f93",
    "367f85a6b881",
    "585a88d14de0",
    "8ed190cc80e5",
    "e1c6af21a05f",
    "12a2b03f91b0",
    "99060230e320",
    "e88776602763",
    "15c588d15a17",
    "47a0e5b1b785",
    "2ddcc6f8eab7",
    "948e1bacdeb0",
    "d2ac54cb0f55",
    "b495575e242c",
    "0d3083fe8fdb",
    "d31693175f16",
    "354ab8460059",
    "69b7d6aeeb2f",
    "187339e8bed3",
    "ae0825eddac7",
    "052aa807d767",
    "1b5757387580",
    "25805659b2fc",
    "4342a14726a1",
    "4fa12eadfa9a",
    "7e7f0d87f866",
    "c7773ff1ab0c",
    "aa9ecb2209e7",
    "3bc67d3660ce",
    "d186bff3cbca",
    "fbee2caef46d",
    "0ee8190923e1",
    "2c1cda6da9bc",
    "7c50e2c649a0",
    "173e324e3431",
    "c67fe91fb166",
    "a2e1ea178262",
    "7ce6cab84ed7",
    "59ba8c131b05",
    "252a1ee57112",
    "453ef8aaed34",
    "9a259d09b5e8",
    "763233abafc1",
    "e69ee035c222",
    "02c09cf74031",
    "5b0f6331336a",
    "cea892bce5d6",
    "89614d66ff8f",
    "fec0efd4a9da",
    "bfa7ff50cc4c",
    "0cd96fec8c1f",
    "307f6d3d7b83",
    "a8cb682a85b5",
    "a9f28275cfd3",
    "32c75194de00",
    "1fa3f07ac02d",
    "73c956758a9f",
    "eb312b73ac01",
    "ddb4cb9dddff",
    "deccb27078ef",
    "64e2df2e3db2",
    "91135a87251c",
    "9b2845624e16",
    "fc35c4d429c5",
    "2546ffc5900d",
    "f319aacaeced",
    "ae4047f8bff5",
    "d5a85186e4fb",
    "f28502146b36",
    "3bb451da8814",
    "6a1320696d44",
    "ccc6aae9bb87",
    "15f829c90bf3",
    "7194f2fd738e",
    "50b9b73717ca",
    "fa618c91cf9c",
    "4a57e4ac3cc4",
    "0262c4413b1d",
    "0a0f889ab0d3",
    "d72776a0ebfa",
    "df764b6a35e4",
    "89e3745e2577",
    "20a5f37aa928",
    "469dbdbf9c7f",
    "593cb08291f2",
    "a6e173c6afd0",
    "31fe344a6fc5",
    "1c7ea01663d4",
    "f8e09f01383d",
    "cff5181a7641",
    "9d086dfaee01",
    "c105070abeeb",
    "75cc231f6a80",
    "6a88bbe6dc66",
    "74bd92d428a4",
    "a90fc3f6eabe",
    "ca2746d430ef",
    "9f3422a172b6",
    "be48187f0443",
    "6b3891d4cc48",
    "fa46d3dff7b7",
    "bc544ba62383",
    "c0c3e19d9cce",
    "72523e9e6263",
    "f04dfdec03c8",
    "26971374d05b",
    "30f68a01767c",
    "9caf3762c904",
    "f03eeebfcf43",
];

// The collections framework-collections.txt names that this root does not hold, when it holds some: their entries
// are not judged stale. A tree holding none (a fixture) or all (the framework checkout) judges every entry.
export function uncomposedOf(root) {
    const framework = [...readFrameworkCollections().keys()];
    const absent = framework.filter((name) => !fs.existsSync(path.join(root, name))).sort();
    return absent.length < framework.length ? absent : [];
}

export function report(scan, allowEntries, { applications = [], root = process.cwd(), ceiling = CEILING, census = CENSUS, uncomposed = [] } = {}) {
    const { files, sites, failures } = scan;
    const out = [];
    const err = [];
    if (failures.length > 0) {
        err.push(...failures.map((failure) => "could not parse " + failure));
        err.push("aid-parity: the tree could not be vetted — this is not a pass");
        return { code: 2, out, err };
    }
    const uncovered = sites.filter((site) => !site.covered);
    const pending = new Map();
    for (const entry of allowEntries) pending.set(entry, (pending.get(entry) ?? 0) + 1);
    const rest = uncovered.filter((site) => {
        const left = pending.get(site.key) ?? 0;
        pending.set(site.key, left - 1);
        return left <= 0;
    });
    const app = applyApplicationLists("aid-parity", applications, rest, { keyOf: (site) => site.key, ownerOf: pathOwner(root), multiset: true });
    const judged = (entry) => !uncomposed.includes(entry.split("/")[0]);
    const left = [...pending].flatMap(([entry, count]) => Array(Math.max(count, 0)).fill(entry));
    const stale = left.filter(judged);
    const unjudged = left.filter((entry) => !judged(entry));
    const pool = new Map();
    for (const digest of census) pool.set(digest, (pool.get(digest) ?? 0) + 1);
    const added = allowEntries.filter((entry) => {
        const count = pool.get(censusDigest(entry)) ?? 0;
        pool.set(censusDigest(entry), count - 1);
        return count <= 0;
    });

    for (const site of sites) out.push(...site.problems);
    for (const site of app.unlisted)
        out.push(
            site.rel +
                ":" +
                site.line +
                " " +
                site.handler +
                " has no assistant path: invoke a declared command, or annotate it // @parity aid:<module>.<aid>:<op> | crud:<db>.<col> | " +
                (site.type === "fox" ? "fox-only" : "ui-only") +
                ": <reason>",
        );
    for (const entry of added) out.push("allow-list entry outside the frozen census (the list may only shrink; cover the site instead): " + entry);
    for (const entry of stale) out.push("stale allow-list entry (no such uncovered site any more; remove it and its CENSUS digest, and lower CEILING): " + entry);
    if (allowEntries.length > ceiling) out.push("allow-list grew: " + allowEntries.length + " entries over CEILING " + ceiling + " — it may only shrink; cover the site instead");
    if (allowEntries.length < ceiling && stale.length === 0) out.push("allow-list shrank to " + allowEntries.length + ": lower CEILING in " + path.basename(SELF) + " to match");
    out.push(...app.failures);
    const failed = out.length > 0;
    out.push(...app.info);
    if (unjudged.length > 0) out.push("not judged for staleness, their collection is outside this composition (uncomposed: " + uncomposed.join(", ") + "): " + unjudged.join("; "));
    const covered = sites.length - uncovered.length;
    if (!failed) {
        out.push("aid-parity OK (" + files + " files, " + sites.length + " sites, " + covered + " covered, " + uncovered.length + " allow-listed of CEILING " + ceiling + ")");
        return { code: 0, out, err };
    }
    const problems = sites.reduce((sum, site) => sum + site.problems.length, 0);
    out.push(
        "aid-parity FAILED (" +
            app.unlisted.length +
            " uncovered site(s) not allow-listed, " +
            problems +
            " bad annotation(s), " +
            added.length +
            " entr(ies) outside the census, " +
            stale.length +
            " stale)",
    );
    out.push("  every UI or Fox action needs an assistant path (a declared command or an aid route) or a declared exception");
    return { code: 1, out, err };
}

// The human-readable parity inventory: one row per site, the coverage counts last.
export function inventory(scan) {
    const cell = (text) => String(text).replace(/\|/g, "\\|");
    const lines = ["# Aid parity inventory", "", "| Site | Handler | Kind | Coverage |", "| --- | --- | --- | --- |"];
    const counts = new Map();
    for (const site of scan.sites) {
        const coverage = site.route ?? "uncovered";
        const form = site.route === null ? "uncovered" : site.route.split(/[: ]/)[0];
        counts.set(form, (counts.get(form) ?? 0) + 1);
        lines.push("| " + cell(site.rel + ":" + site.line) + " | " + cell(site.handler) + " | " + site.kind + " | " + cell(coverage) + " |");
    }
    lines.push("", "Sites: " + scan.sites.length + " (" + [...counts].map(([form, count]) => form + " " + count).join(", ") + ")");
    return lines;
}

// Same entry-point test as check-module-names.mjs: argv[1] keeps the typed path while the ESM main entry is a
// realpath, so an uplinked @boilerplate would otherwise skip the CLI body and pass silently.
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
    const parser = loadParser();
    if (parser === null) {
        const child = spawnSync(process.execPath, ["--expose-internals", ...process.execArgv, ...process.argv.slice(1)], { stdio: "inherit" });
        process.exit(child.status ?? 2);
    }
    const root = process.cwd();
    const scan = findSites(parser, root);
    if (process.argv.includes("--list") || process.argv.includes("--inventory")) {
        for (const failure of scan.failures) process.stderr.write("could not parse " + failure + "\n");
        const lines = process.argv.includes("--inventory") ? inventory(scan) : scan.sites.filter((site) => !site.covered).map((site) => site.key);
        for (const line of lines) process.stdout.write(line + "\n");
        process.exit(scan.failures.length > 0 ? 2 : 0);
    }
    const application = readApplicationLists("aid-parity", [root]);
    exitIfUnreadable("aid-parity", application.failures);
    let uncomposed;
    try {
        uncomposed = uncomposedOf(root);
    } catch (error) {
        process.stderr.write("could not read framework-collections.txt: " + error.message + "\naid-parity: the tree could not be vetted — this is not a pass\n");
        process.exit(2);
    }
    const { code, out, err } = report(scan, readAllowList(ALLOW_FILE), { applications: application.lists, root, uncomposed });
    for (const line of err) process.stderr.write(line + "\n");
    for (const line of out) process.stdout.write(line + "\n");
    process.exit(code);
}
