#!/usr/bin/env node
// @DOC Boot-free check that no import leaves its own module and none is absolute: written imports (allow-list empty since Modularity 15c) and computed import()/this.import (own frozen baseline).
// @gate-scope tree: an application's modules follow the same rule, so offline-gates.mjs --framework runs this on the root, application included.
//
// A module is <collection>/<module>/ under the project root, a collection being a root directory ending in
// -general, -loaders or -modules (the suffixes of check-module-names.mjs). Only files inside a module are
// subject to the rule: DEMO.mjs, @boilerplate/ and other non-module sources have no module to leave. A target
// outside every module (@boilerplate/core included) is a violation. Only collection directories are walked,
// so runtime/, datastore/ and var/ are never reached; inside a module every directory is scanned except
// node_modules/ (installed dependencies, not module source), the one exclusion, named in the OK line.
//
// browser-scenarios/ is scanned, while check-service-factory-imposes.mjs skips it; the difference is
// intended. That rule asks for a this.impose in a module context, which a browser scenario (loaded by the
// standalone browser-check runner, its ß calls evaluated on an instance thread) does not have. This rule
// needs only the file's place in its module: a scenario's import still breaks when the module it reaches
// into moves or is not deployed, so it stays inside its own module like every other file.
//
// A written specifier is resolved as Node's ESM loader does: a URL relative to the importing file's file:
// URL, so percent-encoded segments (./%2e%2e/) climb as they do at load time. The base is the path as
// walked, while Node uses the importing file's realpath; the two agree as long as whole collections are
// linked, the deployment topology.
//
// Read are .mjs, .js and .cjs files and the <script> blocks of .vue files. A written absolute path or file: URL is a
// violation wherever it points, the own module included: it names a directory of one machine. The Vue alias
// "@/<module>/…" is no path but the published frontend surface (@boilerplate/documentation.md, § Includes);
// check-include-imports.mjs keeps it out of another module's include/. A written path given to require() or to a
// function of createRequire() is judged like an import; a computed require() value is not seen.
//
// Computed sites (import-sites.mjs, evaluated by computed-specifiers.mjs): a computed import() and a
// this.import(<value>) (joined to the module root) are judged by the one module every form of their value
// reaches; @boilerplate/tooling/ is not module code and may be imported from the project root. A site whose
// module cannot be read is unvetted: an unresolvable value, a .import() on a receiver other than this, or a
// this.import in a file that overrides a context's import. A reviewed unvetted site is marked with
// `// @import-reviewed <reason>` on the line above it or at the end of its line; the tag is refused on a
// line that resolves, without a site or without a reason. An eval snippet (a file with a top-level return,
// run as a function body, e.g. a migration's script/ tree) is vetted like any module file and counted.
//
// A file tagged `// @standalone-core-import <reason>` (directly in a module directory, or under its
// tooling/) may import @boilerplate/core/ (rules: relative-imports-standalone.mjs); a refused tag fails the
// check. Such imports are printed apart and never touch an allow-list or its ratchet.
//
// Usage:
//   node @boilerplate/tooling/check-relative-imports.mjs           # this project root
//   node @boilerplate/tooling/check-relative-imports.mjs --list    # every violation and unvetted site in allow-list form
// An application's own known violations: <gate>.allow.txt at the root (application-allow-lists.mjs).
//
// Exit codes: 0 clean, 1 a violation or unvetted site outside its allow-list, a refused tag, an entry outside
// a census, a stale entry or a count off its ceiling, 2 the tree could not be vetted (unparsable file).

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadParser } from "./import-specifiers.mjs";
import { findViolations } from "./import-sites.mjs";
import { ratchet, readAllowList } from "./allow-list-ratchet.mjs";
import { applyApplicationLists, exitIfUnreadable, pathOwner, readApplicationLists } from "./application-allow-lists.mjs";

// Re-exported for the checkers that share the walk, the module map and the list format (check-include-imports and
// the other ratcheted checks import them from here).
export { findViolations, moduleOf, walk } from "./import-sites.mjs";
export { censusDigest, readAllowList } from "./allow-list-ratchet.mjs";

const SELF = fs.realpathSync(fileURLToPath(import.meta.url));
const ALLOW_FILE = path.join(path.dirname(SELF), "check-relative-imports.allow.txt");
const COMPUTED_FILE = path.join(path.dirname(SELF), "check-relative-imports.computed.allow.txt");

// The ratchet of written relative imports, in two parts. CEILING: the allow-list holds exactly this many
// entries; one more is growth, one fewer means a fix and CEILING is lowered with it. CENSUS: the first 12
// hex digits of the SHA-256 of every entry line as frozen on 2026-10-04; an entry outside it is refused, so an
// exception cannot be swapped for a new one at equal count. Neither part is ever extended. Both reached zero
// (Modularity 15c): any entry of check-relative-imports.allow.txt is now outside the census and fails.
export const CEILING = 0;
const CENSUS = [];

// The ratchet of computed sites, the same two parts over check-relative-imports.computed.allow.txt, frozen on
// 2026-11-13 when computed import() and this.import became visible (owner decision on the issue "Computed and
// context-overridden imports that leave a module are vetted by no checker"). It never excuses a written relative
// import: those are matched against the list above only. One entry per import site; a listed unvetted site is
// still printed as unvetted, being listed is not a review. Fixing the cross-module sites and reviewing the
// unvetted ones are follow-ups that remove entries and lower COMPUTED_CEILING; neither part is ever extended.
export const COMPUTED_CEILING = 68;
const COMPUTED_CENSUS = [
    "947240796779",
    "a048d5a4e114",
    "c0b39c6bc9fc",
    "d008561ae677",
    "cd9d9abe171c",
    "d25cc76eec9e",
    "19d7ad14c904",
    "abf2241ccf78",
    "cd8cac44cb39",
    "2d681703f5e5",
    "fe155297a1ce",
    "0513e95532d2",
    "6bc1f076fc85",
    "c717202cb244",
    "37425404e28e",
    "d514b8215c87",
    "274881726517",
    "9d410cc43866",
    "394464e9ed2c",
    "0f59053a78ff",
    "fa0954139c01",
    "d5479bfa884d",
    "4766565b768d",
    "b167e8277ef3",
    "05d67d3f48fe",
    "db002e95753c",
    "a6d5d1d8f5b6",
    "6b46d6597b01",
    "3763b9eb14f8",
    "7f60a0ffbae9",
    "eaa6d08d355c",
    "5e419560a111",
    "52017f0420e3",
    "3f6e67bd159b",
    "294c89187908",
    "d6f5ebd0a99f",
    "d6f5ebd0a99f",
    "d6f5ebd0a99f",
    "d496ea9ddd67",
    "3a2a6033b332",
    "606c936d8325",
    "b3c307c488cc",
    "0b00b8d3537c",
    "18865872dfe7",
    "228e7b4ded9e",
    "5a07bd9aac4b",
    "b554ddc61b5b",
    "85326cce14d1",
    "91cd332c81c5",
    "f7eb9a38535a",
    "cd4e5618073a",
    "bae18d3fbc80",
    "a975fd3165f5",
    "b8a1fc30c838",
    "7aeda8e75316",
    "6d43771b0d04",
    "0f68abb32699",
    "33c3da6d2cfd",
    "f61415f72c25",
    "f9f0c5a29253",
    "c4f4b6c6f29f",
    "626d455dacd5",
    "cdf3b8146b2c",
    "b2cc009f5e38",
    "91673a2e1c64",
    "17c4c8ccc8f4",
    "b82525d7f2c1",
    "b82525d7f2c1",
    "b82525d7f2c1",
];

export function report(parser, root, allowEntries, applications = [], computedEntries = readAllowList(COMPUTED_FILE)) {
    const found = findViolations(parser, root);
    const { files, violations, computed, unvetted, reviewed, failures, standalone, refused, tags, snippets } = found;
    const out = [];
    const err = [];
    if (failures.length > 0) {
        err.push(...failures.map((failure) => "could not parse " + failure));
        err.push("relative-imports: the tree could not be vetted — this is not a pass");
        return { code: 2, out, err };
    }
    const checker = path.basename(SELF);
    const written = ratchet(allowEntries, violations, { ceilingName: "CEILING", ceiling: CEILING, census: CENSUS, checker });
    const sites = ratchet(computedEntries, [...computed, ...unvetted], { ceilingName: "COMPUTED_CEILING", ceiling: COMPUTED_CEILING, census: COMPUTED_CENSUS, checker });
    const app = applyApplicationLists("relative-imports", applications, [...written.rest, ...sites.rest], { keyOf: (v) => v.key, ownerOf: pathOwner(root), multiset: true });
    const unlisted = app.unlisted;
    const problems = [...written.added, ...sites.added].length + " entr(ies) outside a census, " + [...written.stale, ...sites.stale].length + " stale";

    for (const r of refused) out.push("standalone tag refused: " + r.rel + ": " + r.why);
    for (const t of tags) out.push("@import-reviewed tag refused: " + t.rel + ":" + t.line + ": " + t.why);
    for (const v of unlisted.filter((u) => u.why === undefined)) out.push(v.rel + ":" + v.line + " " + v.specifier + (v.absolute ? " is absolute, which no import may be (it reaches " + v.reached + ")" : " leaves " + v.own + " for " + v.reached));
    for (const v of unlisted.filter((u) => u.why !== undefined)) out.push(v.rel + ":" + v.line + " " + v.form + " is unvetted: " + v.why);
    out.push(...written.out, ...sites.out, ...app.failures);

    // The findings go last: offline-gates.mjs passes on only the tail of a red gate's output.
    const findings = out.splice(0);
    const failed = findings.length > 0;
    out.push(...app.info);
    for (const v of unvetted.filter((u) => !unlisted.includes(u))) out.push("unvetted (listed, not reviewed) " + v.rel + ":" + v.line + " " + v.form + ": " + v.why);
    for (const v of reviewed) out.push("reviewed " + v.rel + ":" + v.line + " " + v.form + " — " + v.reviewed);
    for (const s of standalone) out.push("standalone " + s.rel + ":" + s.line + " " + s.specifier + " — " + s.reason);
    for (const [dir, count] of snippets) out.push("eval snippets vetted: " + dir + " (" + count + " file(s) with a top-level return)");
    if (!failed) {
        const counts = violations.length + " allow-listed of CEILING " + CEILING + ", " + (computed.length + unvetted.length) + " computed of COMPUTED_CEILING " + COMPUTED_CEILING;
        out.push(
            "relative-imports OK (" +
                files +
                " files, " +
                counts +
                ", " +
                reviewed.length +
                " reviewed, " +
                standalone.length +
                " standalone; node_modules/ not walked: installed dependencies)",
        );
        return { code: 0, out, err };
    }
    out.push(...findings);
    out.push("relative-imports FAILED (" + unlisted.length + " site(s) not allow-listed, " + problems + ", " + (refused.length + tags.length) + " refused tag(s))");
    out.push("  an import never leaves its own module: reach another module through ß.module.X with this.ingress/this.impose");
    out.push("  an unvetted site is made resolvable, or marked after review with // @import-reviewed <reason> (@boilerplate/documentation.md)");
    return { code: 1, out, err };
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
    if (process.argv.includes("--list")) {
        const found = findViolations(parser, root);
        for (const failure of found.failures) process.stderr.write("could not parse " + failure + "\n");
        for (const v of [...found.violations, ...found.computed, ...found.unvetted]) process.stdout.write(v.key + "\n");
        for (const s of found.standalone) process.stdout.write("# standalone " + s.rel + " " + s.specifier + "\n");
        for (const v of [...found.unvetted, ...found.reviewed]) process.stdout.write("# " + (v.reviewed ? "reviewed " : "unvetted ") + v.rel + ":" + v.line + " " + v.form + "\n");
        for (const t of found.tags) process.stdout.write("# refused " + t.rel + ":" + t.line + " " + t.why + "\n");
        for (const [dir, count] of found.snippets) process.stdout.write("# snippets " + dir + " " + count + "\n");
        process.exit(found.failures.length > 0 ? 2 : 0);
    }
    const application = readApplicationLists("relative-imports", [root]);
    exitIfUnreadable("relative-imports", application.failures);
    const { code, out, err } = report(parser, root, readAllowList(ALLOW_FILE), application.lists);
    for (const line of err) process.stderr.write(line + "\n");
    for (const line of out) process.stdout.write(line + "\n");
    process.exit(code);
}
