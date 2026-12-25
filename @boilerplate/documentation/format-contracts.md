# Format contracts: database formats across a quick deploy

A database format is a contract between threads. Every thread that hosts `@database-modules/database` can read and write every collection, and each thread molds a saved document by its own live format. Mold rule 3 drops a field that the writer's format does not declare ([`@database-modules/documentation.md`](../../@database-modules/documentation.md)). Thus, after a quick deploy adds a field, a thread that has not restarted yet drops that field on its next save. The stored records are a third party: a format that they do not satisfy refuses their next save.

This document describes how the quick-deploy plan and its gate find a format change and decide what it needs. It extends [rollout-contracts.md](rollout-contracts.md). Tools:

-   `@boilerplate/tooling/format-evidence.mjs`: the live side, a read-only projection of the deployment.
-   `format-sources.mjs` and `format-static.mjs`: the candidate side, read without execution.
-   `format-plan.mjs`: the classes and the verdicts.
-   `format-sites.mjs`: the closure edges and the named database sites of one file.

## The live side: format evidence

The candidate cannot run before its activation. A source container must not start the framework, and a quick deploy runs the candidate only after its restart. Thus the live formats come from the deployment.

`format-evidence.mjs --print-eval` prints an expression. `quick-plan.sh` sends it base64-encoded to the host, and `bp_format_evidence` prefixes it with `return await` because the CLI treats semicolons inside the projection as a function body. It runs the result through the configured `cli.sh eval` on the worker. The expression is the candidate's own projection, so a host with older code gives the same shape. It runs as system and calls no write API. It reads every collection in the worker's database registry, and every restricted namespace (`ß.db.restrictions()`) through its basedata collection, because the registry never publishes a restricted namespace. For each collection it answers:

-   the database, the collection, the pattern, the `rawjson` flag and the `restricted` flag;
-   the definition source: `program` (no definition document, or a `predefined` one), `seeded` (`_seed: true`), `stored` (a definition document without the marker) or `contextual` (with its template);
-   the contract of the live format (below), and for a stored or seeded definition its document;
-   the indexes and the estimated record count. When the driver refuses them, both are null and the failure is named.

The contract of a format keeps, for each dotted field path, `type`, `mandatory`, `unique`, `default`, `validate`, `validators` and the reference target. For a stored or seeded reference definition the target is the effective source list (`selections`, else the legacy `selection` that a revision before the migration `@migration-modules/2026-12-09-reference-selections` holds; `@database-modules/datafields/module.md`, "Reference sources"), so a key rename with the same targets is no change. Keys that only change the UI are not in it. A function becomes a hash of its text, with each run of white space folded to one space. The static side uses the same function (`contractOf`), so both sides hash the same text the same way.

## The candidate side: definitions and their closure

`format-sources.mjs` lists every program definition (`<collection>/<module>/<pattern>/<key>.mjs` and `<pattern>/<key>/<order>.mjs`) and every definition seed (`<module>/documents/{<db>.collections,collections}/<name>.{json,mjs}`).

A program definition depends on more than its own file. Its **definition closure** holds the files that its value can come from. These edges are followed from file to file:

-   the static and literal dynamic relative imports;
-   the wired `fun/`, `run/`, `store/` and `commands/` entries (`this.<kind>.<name>`, `ingress`, and `ß.ModuleManager.getModuleExports("<module>", "run").<name>`);
-   the handlers `hooks[@sfx]/<name>.*.mjs` of every literal `ß.hooks.<name>` or `this.hooks.<name>`.

These files are in the closure, but the walk does not continue from them:

-   the `ß.<name>.mjs` publisher, or the files that assign `ß.<name> =`, of a global that a walked file reads;
-   the entry files of the definition's own module, and of a module named in a literal ModuleManager lookup.

A pattern can replace the format in its own `run/initDefinition.mjs`: core `database/run/initDefinition` applies the definition's format and then calls it. When that file calls `format.set(` (the `foxaction` pattern sets its fixed action schema there), it is walked as part of the closure of every definition of the pattern, and the static format of these definitions is unknown (`the <pattern> pattern sets the format in <file>`).

Decision: the walk does not continue from a publisher or an entry file. These files run the module loaders, and through them the walk reaches almost the whole tree. Then every change reads as a format change, and every quick deploy loses its scoped rollout. A global without a publisher or an assigner is a core helper. A change in a core tree is a reader and writer change, not a format change.

The **composition set** is counted beside the closure: every module directory named `format-templates`, `datafields`, `datafield-templates` or `collections-functions`; every `run/collectionsDocumentProcessor.mjs` and `run/getCollectionsFormat*.mjs`; `collections/run/collectionsDocumentDefinition.mjs`; `@boilerplate-loaders/database-patterns/`.

An edge of a walked participant file with a computed target is **open**. Each open edge has a scope, the files it can reach:

| Open edge                                                                  | Scope                                                      |
| -------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `import()` with a computed specifier, folder loader with a computed folder | any file                                                   |
| `ß[expr]`                                                                  | a `ß.<name>.mjs` publisher or a file that assigns a global |
| computed hook name                                                         | a hook handler                                             |
| `getModuleExports(<computed>, "<kind>").<name>`                            | `<kind>/<name>.mjs` of any module                          |
| `getModuleExports(<computed>, "<kind>")` without a literal member          | any `<kind>/` file                                         |
| `getModuleContext(<computed>)`                                             | an entry file or a wired file                              |
| literal folder loader `loadModulesFolderFunctions("<folder>")`             | any `<folder>/` file                                       |

A literal package `import("<package>")` is no edge: the quick blockers refuse a manifest change, so packages do not change. `getModuleExports(<computed>, "run")` alone as an `if` test reads no value and is no edge. An open edge in a test, harness or tooling file does not count. A definition with an open edge is **open**.

Each definition then has one state:

-   `changed`: a file of its closure changed, or a file of the composition set changed;
-   `possibly changed via unattributed <path>`: it is open, and a changed participant code file lies outside its own closure and the composition set, and inside the scope of one of its open edges;
-   `unchanged`: none of the above. Only this state is equal to live without a comparison.

A change that no definition closure holds and no open edge can reach is not a format change. The plan then needs no live formats and prints no database line.

A seed is `changed` when its file changed. A deploy without a deployed receipt counts every definition and seed as changed.

## The effective candidate

-   A changed or possibly changed program definition is evaluated statically (`format-static.mjs`). The result is the literal value that the definition returns, merged over its files in the loader's order. A call resolves when its callee is an imported or local function, `this.run|fun.<x>` (own module, `ingress` or a literal ModuleManager lookup) or `ß.format.<p>`, and that callee does not read its parameters. Every other part becomes unknown, with its reason and location. A fully literal value is compared with live. This is also true for a possibly changed definition, because a literal value reads nothing that an open edge can change.
-   A changed seed of a live `seeded` definition: the seed's formalization is compared with the stored formalization.
-   A changed seed of a live `stored` definition: the stored definition wins. The plan prints `seed <file> differs from the stored definition; the stored definition wins (no _seed marker)` and reports no format change.
-   A changed composition file makes every stored and seeded format unknown. A changed `datafields/<order>.<fieldtype>.mjs` affects only the definitions that use that field type.
-   A contextual collection follows its template.
-   A changed definition or seed without a live row is unknown (`no live row for <db>.<collection> in the evidence`). The evidence cannot tell a new collection from one it could not read. A "new collection with 0 records" would downgrade every blocking class.

## Classes

| Class | Effect |
| --- | --- |
| added optional, default changed, constraint relaxed, field removed, non-unique index changed | compatible |
| rename (a field removed and a field added in one collection), type change, new mandatory, new unique or unique index, reference target change, validation added or changed | blocking while `records at plan time (estimate)` is above 0 |
| not literal, possibly changed and not literal, composition changed, no live row | unknown |

The record count is `estimatedDocumentCount` at plan time, an estimate. At 0 a blocking class is downgraded to compatible (`downgraded: no stored record at plan time`), and its verdict is at least `coordinated`, never waves: a record that a thread writes during the rollout is a stored record of the old format.

## Verdicts

Every changed collection prints `database <db>.<collection> [<pattern>, <source>]: <changed via …>`, its `field`, `index`, `records at plan time (estimate)` and `threads <T_db> (unchanged source: …)` lines, its named `writer` and `reader` sites, two moment lines and the verdict.

-   `moment definition-spread`: when each thread gets the new definition. A program or composition change reaches each thread at its restart. The worker installs a seeded definition during its boot, locally; the other threads read it at their own start. A stored definition does not change.
-   `moment code-restart`: the threads of T_db keep the old format until each restarts.

The verdict, in this order:

1.  **refuse**: a blocking class. The line is `contract refusal: db:<db>/<collection>: <class> <field>: existing records need a migration or a compatibility sequence before any release — migration: …; compatibility sequence: …; then the full release`. The migration is a module in a `*migration-modules` collection. The compatibility sequence adds the new shape as optional, fills it in, then constrains it or switches the readers, and removes the old shape in a later release. A full restart alone does not make old records valid.
2.  **unproven**: the candidate format is unknown, T_db is unknown, or a named writer in unchanged code replaces documents (or has an unknown style) while a field is added. The line is `scoped rollout unproven: db:<db>/<collection>: <reason>; record compatibility is not proven, and a full restart does not prove it`. The rollout action reads `full`, because a scoped rollout is not proven.
3.  **waves**: only default changes, non-unique index changes and, on a `rawjson` collection, added or removed fields.
4.  **coordinated over T_db**: every other compatible change on a molded pattern. The threads of T_db that the plan does not restart print as `contract include <thread>: reads and writes db:<db>/<collection> (unchanged source)`. A seeded change also adds the edge "worker ready before its peers".

## The gate

`quick-deploy.sh` runs `contract-plan.mjs gate` without `--formats` first. When no definition, seed or composition file can have changed, the gate decides as before. Otherwise it exits `3` with `needs format evidence: <definitions>`. `quick-deploy.sh` then reads the live formats with one read-only SSH call (`quick_plan_formats`) and runs the gate again with `--formats <file>`:

-   With evidence, the gate refuses the proven blocking classes only. An unknown format is advisory: it reads `unproven` in the plan and does not stop the deploy.
-   Without evidence (the CLI is down, the eval answers no evidence, or the read times out), the gate refuses: `contract refusal: database format gate did not run: live definitions unreadable (<reason>)`.

When a refusal names a database format, the deploy stops with the migration or compatibility path first and the full release after it.

**Behaviour change.** Before format contracts, the gate let a quick deploy go on when a definition changed. Now the gate stops the quick deploy when the live definitions cannot be read and one of these is true: a file of a definition closure, a seed or a composition file changed, or a changed file lies in the scope of an open edge of a definition. A deploy that changes no such file runs the gate as before: no live format read, no database line, the same rollout. In the framework tree, 2 of 75 program definitions are open: the `collections` meta-collection (its computed pattern lookups reach only `run/getCollectionsFormat.mjs` and `run/collectionsDocumentProcessor.mjs`, which are in the composition set) and a definition whose closure runs a literal `permissions/` folder loader. The plan (`bp_quick_evidence`) always reads the live formats with the host evidence, because it reads the deployed receipt in the same call. It uses them only when a definition can have changed.

## Limits

-   The static side reads literals only. A builder that takes parameters, reads `this`, or returns a value it changes reads unknown.
-   The closure does not walk on from a publisher, an assigner or an entry file, and it does not follow core trees. A format that a definition takes from a module context member or a core helper changes without a closure change. The static side reads such a member as unknown, so a changed definition that uses it reads `unproven`, but an unchanged one reads equal to live. Example: the `foxaction` pattern takes its action schema from a module context holder that `fox-actions` fills, so a change in `@fox-modules/fox-actions/fun/actionFormat.mjs` does not mark the foxaction definitions changed.
-   A restricted namespace is read through its basedata collection as system. If the driver refuses its indexes or count, the count is null, and a blocking class is refused, not downgraded. A raw restricted namespace (registered without a definition, for example the share journal) has no basedata collection and no format, so the projection skips it.
-   The transport: the projection travels base64-encoded (about 8 KiB) inside one SSH command and one `cli.sh eval` argument; Linux limits one argument to 128 KiB. The answer is one line of any size. `test-format-plan.mjs` checks the size bound and an 8 MiB answer through `bp_format_evidence` offline. The real SSH and `cli.sh eval` path runs only on a deployment.
-   A program definition's declared `indexes` are not compared. Stored and seeded declarations are compared as data.
-   Named database sites are literal chains `ß.database("<db>").collection("<c>")` and `ß.<pattern>(…).collection(…)`, with `const` aliases. A computed name is a generic path; T_db covers it.
-   The worker's live formats stand for every thread.
-   The selftests in `@database-modules/collections/selftest@worker/format-contract-*.mjs` prove the plan on a running deployment. The agreement selftest compares the static contract of every fully literal program definition with the live one.
