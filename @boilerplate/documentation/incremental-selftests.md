# Incremental Selftests

This document specifies the framework's change-based selftest selection system (Selftests 01–04 and 06).

`tests.sh --affected` selects tests by module: the module rule of [Stored results](#stored-results) decides what a change puts under check. To use the command, start with [Run the affected tests](#run-the-affected-tests). The file-level code graph (02) and the resource mapping (03) are separate tools. They neither add nor remove a test of `--affected`.

## Architecture

The system runs in four stages inside `@boilerplate/tooling/`:

1. **Inventory and diff (01)** — `selftest-inventory.mjs` (`selftest-inventory/v1`), `selftest-discovery.mjs`, `selftest-declarations.mjs`, `selftest-reconcile.mjs`, `selftest-paths.mjs`, `selftest-diff.mjs` (`selftest-snapshot/v1`, `selftest-diff/v1`). See [Inventory and diff](#inventory-and-diff).
   - Indexes registered tests per application, thread, module, and stable `<module>/<name>` key.
   - Supports live runner inspection (`ß.selftest.inventory()`, CLI `--inventory-json`) and boot-free static discovery with zero test body execution.
   - Compares a candidate tree (including uncommitted files and symlinks) against a trusted baseline using SHA-256 digests and normalized executable modes.
   - Detects additions, deletions, modifications, mode changes, and cross-module renames while preserving `oldOwner` and `newOwner`.
   - Reports absent or incompatible baselines and unmapped changes as conservative `full` fallbacks. An unknown test population and a duplicate key make the plan `incomplete`.

2. **Code dependency graph and impact (02)** — `selftest-graph.mjs` (`selftest-graph/v1`), `selftest-impact.mjs` (`selftest-code-impact/v1`).
   - Reuses `contract-inventory.mjs`, `contract-cache.mjs`, `contract-sites.mjs`, `format-sites.mjs`, `reload-hosting.mjs`, and `reload-targeting.mjs`.
   - Builds reverse dependencies across relative imports, module wiring (`fun`, `run`, `store`), `ingress`/`impose`, service factories (`ß.<name>.mjs`), hooks, RPC, IPC, ChannelIO, and folder loaders.
   - Traverses both baseline and candidate graphs, handles cycles, isolates independent modules on the same thread, widens open dynamic edges conservatively, and escalates core framework, runner, loader, and master thread-definition changes to `full`.

3. **Format, config and data dependencies (03)** — `selftest-resources.mjs` (`selftest-resources/v1`), `selftest-resource-files.mjs`, `selftest-resource-values.mjs`, `selftest-resource-impact.mjs` (`selftest-resource-impact/v1`), `selftest-resource-readers.mjs`, `data-access.mjs`. See [Resource snapshots](#resource-snapshots).
   - Defines versioned resource keys: `format:`, `contextual:`, `stored:`, `ref:`, `seed:`, `fixture:`, `permission:`, `config:`, `env:` and `query:`.
   - Reuses `format-evidence.mjs` (`contractOf`) and `format-plan.mjs` (`formalContract`) to track effective definitions, UI overrides (stored definitions win over source seeds), contextual templates, referenced collections, and empty-to-non-empty query flips.
   - Never writes raw secrets, tokens, personal data, or document bodies to persisted diagnostics; sensitive inputs without safe version identifiers are marked `volatile` and widen conservatively.

4. **Planner, dispatcher and CLI (04)** — `selftest-exec.mjs` (command line, `selftest-affected/v1`), `selftest-candidate.mjs` (snapshot with module content, stored results), `selftest-services.mjs` (running services), `selftest-plan.mjs` (`selftest-plan/v2`), `selftest-dispatch.mjs` (requests and replies), `selftest-state.mjs` (unresolved tests, release proof), `selftest-explain.mjs`. `tests.sh` starts it.

A run can also record which calls, hooks and reads each test really made (Selftests 05). These records are kept apart from the four stages. They do not change the selection of `--affected`. See [Selftest Observation](selftest-observation.md).

## Stored results

A passed test stays valid until one of its inputs changes. The unit is the module. A module has one generated file, `<collection>/<module>/testresults.json` (`module-testresults/v1`):

| Field | Content |
|---|---|
| `content` | one identity of the inputs below without `mode`: a caller sees from it which content the file describes |
| `codeChecksum` | the files of the module without its tests and its `*.md` files |
| `testsChecksum` | `selftest*/` and `browser-scenarios/` of the module |
| `coreChecksum` | `@boilerplate/core`, the start files and `node-version` of `@boilerplate`, `@boilerplate-loaders` and `@boilerplate-general`, without their tests |
| `dependencies` | the `codeChecksum` of each direct dependency: an ingress target, or the owner of a service factory such as `ß.database` |
| `testDependencies` | the `codeChecksum` of each module that only the tests reach |
| `mode` | `development` or `production` |
| `tests` | result, threads and time of each test |
| `verifiedAt` | the time of the drive |

The file is valid when all these inputs are equal to the current tree and it holds a pass for each test on each thread where the drive would run it. A pass on the worker only is not enough for a test that the worker and the admin thread plan. One difference runs the whole module. The application is not part of the key: D250 and flexpont use the same file for the same framework module.

- `module-content.mjs [<root>]` prints the checksums and the direct dependencies of a tree. It ignores the generated files that the anchored collection lines of `.gitignore` name.
- `module-results.mjs` holds the rule: `invalid` (why a record cannot be used), `scopeOf` (which modules a change puts under check) and `recordsOf` (what a finished drive proves). `tests.sh --affected` uses `scopeOf` and `invalid` and has no rule of its own.
- `module-scope.mjs [<root>]` prints what a caller that plans drives needs of a tree: `declarations` and `subscribers` of the hooks with their signatures, the direct `dependencies`, and `contents`, the `content` identity of each module. devpanel uses it as its pool's hook reader.
- `stage-module-selftest.sh <instance> <starter> --results=<file> <filter>...` leaves out the modules with a valid record. `<file>` is a `module-testresults-set/v1`: `{ schema, records: { "<collection>/<module>": <record> } }`. The tree-wide guards always run. The output says for each module why it runs or is reused, and it ends with `== <path>/module.testresults` and the new records: `{ schema, records: { "<collection>/<module>": <record> }, failed: { "<collection>/<module>": <reason> } }`. A reused module is in neither: the report has each of its tests with `reused`. Each entry of the report names the `module` of its test. The caller stores the records. Nothing in the framework writes a `testresults.json`.

The drive compares the results with the threads that plan each test. A module that ran has one of three outcomes:

| Outcome | When | Where it is |
|---|---|---|
| passed | Each planned test passed on each of its threads. | `records`. The caller stores the record. |
| failed | A test failed on a thread, or it has no result on one of its threads. | `failed`. The drive failed, and the caller removes the older record. |
| skipped | No test failed or is missing, but a test skipped itself. | In neither map. The drive did not fail. The output says `no stored result for <module>: skipped itself: <key> on <thread> (<reason>)`. |

A tree-wide guard is in no record, because each drive runs it. A module with such a guard is thus never reused. The result of the guard counts for its own module: when the guard fails, has no result or skips itself, the module has the outcome of the table.

The report names the owner of a test from the module registry of the instance, not of the tree that holds the script. A module name that exists in two collections has no certain owner: its module gets no record, and no stored record of it is reused.

**A test skips itself** when it returns `ß.selftest.skip("<reason>")` because a prerequisite is absent. The runner marks this result with `selfSkipped`. The CLI names these tests in the line `<thread>: skipped by the test itself: <keys>`, and the report repeats the mark on the entry. Only this mark and a reason make a skip deliberate. The text of a reason proves nothing: the runner also gives a reason to a test that it did not start.

- A skip without the mark or without a reason counts as "did not run". Examples are a deadline, an orphan and a cancellation. A test without a result line and a thread that ended before its complete reply count in the same way.
- The worst outcome of all threads decides: failed before skipped, skipped before passed. A pass on one thread does not replace the missing result of another thread.
- A heavy test that `--skip-heavy` leaves out is not planned. It is in none of these rules.
- A skipped module runs again in the next filter drive on the same instance. The caller can still have an older record that is valid for the same content: a failure makes a module run in spite of its valid record. The file `runtime/modules-tier/selftest-failed.tsv` of the instance names each such failure as `<thread><tab><key>`. While a module is in the file, a filter drive that selects it reuses no record of it. A line goes when its test passes on its thread, or when a drive with `--results` that selects the module no longer plans the test there. A test that skips itself, a missing result and a drive that does not select the module resolve nothing. A test that skips itself in a module of the file gets a line too. The SKIP lines of the output and the entries of the report name each test with its reason.
- Do not add a field to `module.testresults` without a change of its reader. devpanel refuses a file with an unknown field, and then no record of that drive is stored.

A changed core makes every record invalid, but it starts no run. A change that breaks only an indirect dependent is found by the weekly full verification. `verify.sh` and `tests.sh --full` read no record.

## Inventory and diff

Print each stage as JSON. The command runs no test, writes no file and needs no running application:

```bash
bash @boilerplate/tooling/tests.sh --inspect inventory
bash @boilerplate/tooling/tests.sh --inspect snapshot > <baseline file>
bash @boilerplate/tooling/tests.sh --inspect diff --baseline <baseline file>
bash @boilerplate/tooling/tests.sh --inspect resources --formats <evidence file> > <resource file>
```

`--inspect inventory` exits `1` when `complete` is false. `--inspect snapshot` exits `1` when it could not read a file or the content of the modules, or when the tree changed during the read. `--inspect resources` exits `1` when it could not read the format evidence, `config/` or the tree. All still print the JSON.

### Inventory (`selftest-inventory/v1`)

| Field | Content |
|---|---|
| `application` | The starter name: `--starter`, else the first `.mjs` of `applicationFiles` in `deployment-scope.json`, else the directory name. |
| `complete` | False when `incomplete` or `duplicateKeys` has an entry. |
| `incomplete` | One line for each part that the inventory could not read. The line names the module or the declaration. |
| `duplicateKeys` | `{ thread, key, existing, overwriting }`: two sources that register one key on one thread. The runner keeps `overwriting`. |
| `threads.<thread>` | `lifecycle`, `roles`, `testCount` and `tests`, keyed by `<module>/<name>`. |

Each test has its `application`, `thread`, `collection`, `module`, `source`, `loader`, `role` and `variants`. It has the declarations `once` (the thread that represents the role), `heavy`, `benchmark`, `destructive`, `external`, `isolated`, `serial`, `serialModule`, `treeWide`, `ownDriveOnly` and `system`. `selected`, `skipped` and `skipReason` give the decision of the runner for the options of the request. Two applications that link one framework file have the same `source` and different `application`, `thread` and `once` values.

### Thread declarations

The static inventory reads each `threads.mjs` without running it. The master calls the default export as a function, so an exported object is an `incomplete` entry. The file must hold only that function, and the function only one `return` of an object. Any other statement is an `incomplete` entry. In the returned object the inventory resolves literals, `this.module`, `process.env.NODE_ENV`, `===`, `!==` and the conditional operator. `NODE_ENV=production` selects production mode; every other value selects development mode.

An expression that it cannot resolve is an `incomplete` entry, also in a property that decides no test, because it can stop the boot. Each thread, `roles` and each role must be an object, `lifecycle` must be `service`, `essential`, `task`, `manual` or absent, and one thread name must have one `threads.mjs`. A computed name of a thread, a role or a property must resolve to a string: the master takes every other value as its text, for example `undefined`. An arrow function does not receive `this.module`. The inventory also runs the dependency check of the master (`resolveDependencies`), so a dependency on an absent thread is an `incomplete` entry. If an application needs another form, give the live registry with `--registry <file>` (`{ dev, threads }`). The file must state `dev`, and its threads have the same shape rules.

An `incomplete` entry makes the plan `incomplete`, also with `--full` and when other threads are valid. The plan and the dispatch then exit `4` and name the entry.

### Test files

The static inventory registers a test file as the selftest loader does (`@boilerplate-loaders/selftest/include/load.mjs`):

- The default export must be a function or a class, directly or by the name of one top-level declaration. A file with another default export is not counted and is an `incomplete` entry.
- A declaration must be a constant with a plain name and a literal value, or a function or class that nothing reassigns. A re-exported, destructured or changeable declaration, and `export *`, are `incomplete` entries.
- A file that does not parse, or that imports a relative path that does not resolve to a file, is an `incomplete` entry: the runner registers it as a failing test without declarations.
- The directories are the targets of the loader in its order: no suffix, the thread, the mode, then each role with its properties. A thread or a role can have the name of a mode. For a duplicate key the later file stays.
- A `selftest/` directory in a `-general` or `-loaders` collection is not counted: these collections load before the selftest loader.
- A module link that names no directory, a module name that one thread loads from two collections and a `selftest@servers.port:<n>` directory on a thread with the `servers` role are `incomplete` entries.

An item can be an `incomplete` entry only where the master or a thread reads it. A module of the other run mode, a collection for an absent thread and a file for another thread are not read.

`test-selftest-loader-forms.mjs` holds the table of these forms and compares each one with the real master checks, thread registry, module manager, loader and runner.

Limits: the static inventory runs no code and reads no instance configuration. It does not see these cases:

- A test file that parses but fails during its import, for example on a package, a missing export or a top-level error. The runner registers it as a failing test without declarations. The static entry keeps the declarations.
- A boot that stops for a reason outside the thread declarations, for example a port conflict, a `listeners.mjs`, a `boilerplate.mjs` or a `module.mjs`.
- A persona thread, which takes its roles at launch.

### Static and live populations

`ß.selftest.inventory()` and `selftest --inventory-json` give the registrations of one running thread. `normalizeRunnerInventory` converts them to `selftest-inventory/v1`. Do not compare the total counts: the two populations are different. `reconcileInventories` (`selftest-reconcile.mjs`) compares each thread and gives a named rule for each permitted difference:

| Rule | Reason |
|---|---|
| `pending-migration` | A migration module (`migration.json`) loads on the worker only, and only while its completion record is missing. The static entry has the variant `deferred:pending-migration`. |
| `thread-not-asked` | No answer of this thread is in the live inventory, for example a task that ended or a manual thread. |

Every other difference is an error. It names the thread, the test key, the field and both values. An `incomplete` entry of either side is also an error. Use the same selection options on both sides. An ephemeral instance also skips `external` tests; pass `{ ephemeral: false }` to the live inventory to compare it.

### Diff (`selftest-diff/v1`)

Each change has `kind`, `path`, `oldPath`, the owners, the digests and the modes of both sides. Links and deployed copies have the same logical paths. The snapshot and the baseline both omit `runtime`, `datastore`, `secrets`, `fox-release` and `project.log` at the root, and `node_modules`, `.git`, `.cache`, `dist` and `__pycache__` at each depth except as the name of a module. In a collection they also omit each dot file that is not `.mjs`, such as `.gitignore`. Outside the collections they omit every dot path except the `.gitignore` at the root: the module checksums leave out what it names, so it is an input of the module rule. They keep all files that the runner can register, for example `.name.mjs` and each file of a module with the name `.cache` or `dist`. A release receipt does not record `config/`. The diff then leaves the config files out of `changes`, reports `unknown-prior-config` and widens the scope to `full`. It does this also when the candidate has no config files, because they can be the files that were removed. A receipt also has no module content, so a plan against a receipt is always `full`. Use a snapshot as the baseline.

A file in `<module>/documents/` can have the name of a record. Snapshots, diffs, plans and explanations replace that name with `doc-<digest>`: `<module>/documents/<target>/doc-<digest>.json`. The digest is stable and different for each path. The name of a definition seed stays, because it is the name of the collection. A warning gives the public path and the error code.

`conservativeScope` is `none`, `bounded` or `full`. Each uncertainty has a `code`, a `scope` and a `reason`:

| Code | Reason |
|---|---|
| `absent-baseline` | No baseline file. |
| `incompatible-baseline` | An unknown schema, an invalid entry, an incomplete snapshot or another application. |
| `unknown-prior-config` | The baseline is a release receipt without `config/`. |
| `unmapped-change` | A change outside modules, `@boilerplate` and `config/` that is not documentation, or a candidate path that could not be read. The root files `version` and `.gitignore` are no such change: their effect is known. |

## Resource snapshots

A resource snapshot (`selftest-resources/v1`) records the inputs that can change while the source stays the same.

`tests.sh --affected` compares one snapshot of the baseline with one of the candidate and reports the difference in `change.data`. **The difference selects no test and starts no full run**, because the module rule does not cover instance data. Read the reported keys and add the tests that need them with `--extra`. The mapping from a resource to tests below (`computeResourceImpact()`) is a separate tool; the command does not use it.

### Capture

Use the same instance, the same thread (the worker) and the same `format-evidence.mjs` for both sides. Capture the baseline when the trusted source snapshot is made. Capture the candidate after the change and immediately before the plan. If the candidate changes a program definition, deploy it to staging first: the evidence shows the definitions that the running worker uses.

1. On the deployment, write the effective formats to a file. The read writes nothing. Continue only when the command exits `0`. The file holds the JSON value and the closing line `... DONE` of the CLI; step 2 accepts exactly this form, or the JSON alone. A failure banner, other text after the value or a row without its name, source, contract, indexes or stored definition is an error:

    ```bash
    bash @boilerplate/tooling/cli.sh eval "return await $(node @boilerplate/tooling/format-evidence.mjs --print-eval)" > runtime/temporary/formats.json
    ```

2. Make the snapshot from this file, `config/` and the seed and fixture files:

    ```bash
    bash @boilerplate/tooling/tests.sh --inspect resources --formats runtime/temporary/formats.json > runtime/temporary/resources-baseline.json
    ```

3. Make the change, do steps 1 and 2 again for the candidate, then compare:

    ```bash
    bash @boilerplate/tooling/tests.sh --affected --plan --explain --baseline <source snapshot> --baseline-resources runtime/temporary/resources-baseline.json --resources runtime/temporary/resources-candidate.json
    ```

The command does not capture permission scopes, environment values or query state. A tool that knows them gives them to `buildResourceSnapshot()`. The permissions of a stored definition are part of the stored definition.

### Contents

| Key | Version | Tests that a change selects |
|---|---|---|
| `format:<db>/<collection>` | Field contract with validators, indexes, pattern | Tests that read or write the collection ([Mapping to tests](#mapping-to-tests)), tests of the module that defines it, and validation tests that name it |
| `stored:<db>/<collection>` | The complete stored, UI-edited definition | As `format:` |
| `contextual:<db>/<collection>` | Template and contract | As `format:`, for the instance and its template |
| `ref:<from>-><target>` | Target | None: the `format:` key of `<from>` changes too |
| `seed:<path>` | File digest | Tests that read the seed file, and as `format:` when no stored definition wins |
| `fixture:<path>` | File digest | Tests that read the file, and tests that read the collection it fills |
| `permission:<scope>` | Value digest | Tests of the module with that name, and permission tests |
| `config:<file>`, `env:<name>` | Value digest | All tests: no contract names the readers |
| `query:<db>/<collection>#<name>:<contract>` | Version identifier (`records`), or empty against non-empty (`existence`) | Tests that read or write the collection or its template |

A change of a definition also selects the tests of its contextual instances and of the formats that reference it. Each selected test has its path in the result. A seed for every database is inactive only when each database with the collection has a stored definition.

A seed has two kinds of dependents. The consumers of the active format depend on the collection. A test that reads or imports the seed file depends on the file. An added, changed or removed seed under a stored definition is reported as `seed-under-stored-definition`. It selects only the tests that depend on the file, and nothing when there are none. A test that builds the path of the file is found by the name of the file in its source.

A query with only a count has no version, because the same count can hold other records. It is volatile. An existence check (`absenceCheck`) needs only the count. The two contracts of one query are two keys, so the order of the input has no effect. A filter adds its digest to the key. Two reads of one key that disagree are volatile.

A version identifier is a text that is not empty, a safe integer, a bigint or a valid date. Two different identifiers never have the same version, also when they have different types (`7` and `"7"`). Each other identifier, for example an object, is volatile. A configuration, environment, permission, file or format value is volatile when it has, or holds, a type without an exact text: a function, a class instance or an invalid date. Convert such a value to an exact text before the capture.

The digests keep the order of the keys, because the order is a part of a compound index, a sort or a list of options. The list of indexes has no order. The comparison reads each recorded field, not only the digest.

### Mapping to tests

`data-access.mjs` finds each `.collection(<name>)` call in a source file, in each form: with `()` for the driver, through a database handle, with a literal or with a constant of the same file. It also finds the collections that the aggregation stages `$lookup`, `$graphLookup`, `$unionWith`, `$out` and `$merge` name. From each access, `selftest-resource-readers.mjs` follows the reverse dependencies of the code graph, also into other modules. A test is selected for one of these reasons:

| Reason | Condition | Path in the result |
|---|---|---|
| Reached | The test, or code that it depends on, holds the access. | The file with the access, each file between, the test |
| Kept | The module of the access has the test, and the graph does not prove what the test reads. The reason names the first expression that hides a read. | The file with the access, the test (`module-test`) |
| Computed name | The test depends on code that opens a collection with a computed name, or its module has such code and the reads of the test are not proven. | The file with the computed name, the test |

`import()` with a constant or with `new URL(...)` is followed too. The graph proves what a test reads only when the test and all code that it imports or calls through `this.fun` and `this.run` use nothing but literal `find` or `count` reads, files with a literal path beside the source (`new URL("./file", import.meta.url)`), and harmless parts of Node and `ß`. Each import and each wired function must also have an edge in the graph. A dynamic import without a literal, an encoded file name and each other open edge end the proof. A proven test that does not reach the access is not selected. So a record change does not select a fixture test of the same module, and a fixture change does not select a record test. Write a fixture test in this form to isolate it.

A change is bounded only when a test is reached or kept through a real access. The module of a definition and a computed name prove no reader. Without a proven reader the mapping is `full` (`unbounded-<kind>-change`).

### Unknown reads

An empty collection list without failures is a known absence. Two complete, equal snapshots give an `empty` mapping. Each gap below gives a `full` mapping, and an entry in `change.data.uncertainties` of an `--affected` plan. The reason names the side, except for `default-database-changed`, which compares both:

| Code | Reason |
|---|---|
| `missing-resource-baseline`, `missing-resource-candidate` | Only the other side was supplied. |
| `invalid-resource-snapshot` | The file is missing, unreadable, not JSON, of another schema, malformed, or its digest does not match. |
| `stale-resource-snapshot` | The snapshot is marked stale. |
| `default-database-changed` | The default database is different: code that names no database reads other data. |
| `inaccessible-data` | The collector had failures or gave no evidence, or `config/` or the tree could not be read. |
| `volatile-resource` | An input without a version: an unknown definition source, unread indexes, a query count, two reads that disagree, a sensitive input. |

Without `--baseline-resources` and `--resources` the plan covers source changes only, and `change.data` is null. The plan then says that the instance data was not compared. It never says that the data is unchanged.

A snapshot holds names and digests. It counts the failures of the collector and does not hold their text. A sensitive config or environment name is volatile, and its value is not read into the snapshot.

### Limits and missing live evidence

- Most framework tests use `this` or `ß` in a form that is not proven, and many framework modules have a computed collection name. The selection for a system collection is therefore wide: in the framework tree an insert into `users` selects 1536 of 2103 registrations. The selection is small where the tests are proven.
- A test that is not proven and has no connection in the graph to the changed resource is not selected when another reader is known. For example, a test of another module reads the records through a global value. Such a test is in the mapping only when the mapping is `full`.
- A collection that a file opens in another way, for example through `Reflect` or a renamed `collection` method, is not an access. The tests of that file are then not selected, and the mapping widens only when no other reader is known.
- A digest of a file name hides the name. It does not protect a name that a reader can guess.
- The collector records no time or release. A snapshot that became old is not detected: capture it again.
- The fixtures run the real collector over a substitute runtime. No run has yet compared two captures of a live deployment around a real UI edit, or used a real release receipt with an instance `config/`.

## Run the affected tests

Run the command on the deployment as `codepad`, from the project root. It uses the running services. Deploy or reload the candidate first: the tests run the code that the threads loaded.

1. Make the baseline while the tree is one whose tests passed, for example after a successful `verify.sh` and before you deploy a change:

    ```bash
    mkdir -p runtime/selftest-affected
    bash @boilerplate/tooling/tests.sh --inspect snapshot > runtime/selftest-affected/baseline.json
    ```

    Use the file only when the command exits `0`. `--affected` takes this path when you give no `--baseline`. Without the file it takes the release receipt, and the run is full.

2. Deploy the change. Preview the plan and read the reasons. Without its running services, the command still prints the plan from the source, names each missing service and exits `5`:

    ```bash
    bash @boilerplate/tooling/tests.sh --affected --plan
    ```

3. Run the tests. `--explain` prints the same reasons before the run:

    ```bash
    bash @boilerplate/tooling/tests.sh --affected --explain
    ```

4. Add scope that the module rule does not cover, or run everything:

    ```bash
    bash @boilerplate/tooling/tests.sh --affected --extra <module> --extra =<module>/<test>
    bash @boilerplate/tooling/tests.sh --affected --full
    ```

Keep a baseline until the tests of a later tree passed, then make a new one. Nothing updates it for you. Do not make a baseline from a tree with failed or skipped tests: the modules that changed before it are no longer under check. Only the unresolved tests of the last attempt stay.

### What runs

| What changed | What runs |
|---|---|
| nothing, or only a stored result | only the tree-wide guards (`treeWide`, not `heavy` and not `ownDriveOnly`) |
| the code of a module, also a data file in it | the tests of the module and of its direct dependents |
| the tests of a module | the tests of that module |
| the code of a module that a test reaches with `ingress.ontest.extra` | the tests of the module that holds the test |
| a new module, or a module under check without a stored result | all its tests |
| the last check of a module failed or was interrupted | the tests of that module again, also when it did not change |
| only documentation (`*.md`, `changelog/`, `@boilerplate/documentation/`) | only the tests that check the changed file, and no guard: `tester@dev/offline-gates` for a `module.md`, `documentation/skill-linker` for a `*.md` file in `<module>/skills/`, `selftest-cli/incremental-selftests-offline` for [selftest-observation.md](selftest-observation.md), nothing for another file |
| the core | no test for the core itself; every stored result becomes invalid |

The guards run in every other plan. Documentation that changed beside a source adds its tests to that plan. `DOCUMENTATION_TESTS` in `selftest-plan.mjs` holds these tests: add a test there when it starts to read another `*.md` file of the tree. A stepped `version` beside documentation counts as documentation only. A module under check is left out when its `testresults.json` is valid. A module that is not under check does not run, also when it has no result.

**Accepted limit:** a change that breaks only an indirect dependent is not found. Example: `invoice` depends on `company`, `company` on `database-view`, `database-view` on `database`. A change in `database` runs the tests of `database` and `database-view`. The weekly full verification finds the rest.

**Not covered by the rule:** `config/`, the files of `@boilerplate` outside the core checksum (for example `@boilerplate/tooling/`), `version` and `.gitignore` at the root, another `*.txt` file, a changed file mode, a `testresults.json` that is not at the root of a module, and instance data (records, stored definitions). The plan names the changed files in `change.uncovered`. It never counts them as unchanged or tested. Add the tests that need them with `--extra`.

**Full run as a fallback:** when the scope cannot be bounded, the plan is `full` and `fallbacks` has the reason:

| Code | Reason |
|---|---|
| `absent-baseline`, `incompatible-baseline`, `unknown-prior-config` | See [Diff](#diff-selftest-diffv1). |
| `baseline-without-modules` | The baseline is an older snapshot without module content. |
| `unmapped-change` | A changed file that no module, `@boilerplate` or `config/` owns, except documentation, `version` and `.gitignore`, or a candidate that could not be read completely. |
| `corrupt-state` | The file with the unresolved tests is unreadable. |
| `forced-full` | `--full` was given. |

### Options

Give each option with a value once; only `--extra` can repeat. A value that is missing, empty or starts with `--` is an error, and no test runs.

- `--affected`: select by the module rule.
- `--plan`: print the plan and stop. It runs no test and writes no file. It asks the services only for their state and their registrations. The tests of a service that does not answer come from the source only.
- `--explain`: print the reason for each module, test, skip and fallback.
- `--json`: print one JSON document. The output of the tests goes to standard error.
- `--full`: run all tests through the same plan and dispatch. `tests.sh --full` without another option is the sweep that `verify.sh` uses.
- `--extra <scope>`: add a module, a thread, a source file, a key prefix with a slash, or one `=<key>`. Repeat it for more. A scope that names nothing makes the plan `incomplete`.
- `<filter>`: keep only the matching tests of the plan, as substrings or `=<key>`.
- `--skip-heavy`: leave heavy tests out. Without it they run. The plan shows each one as skipped, and it never counts as a pass.
- `--baseline <file>`: a source snapshot. Default: `runtime/selftest-affected/baseline.json`, then the release receipt.
- `--candidate <dir>`: the project root of the candidate (default: this project). Its own services run the tests.
- `--receipt <file>`: the release receipt (default: `runtime/releases/current-receipt.json`).
- `--registry <file>`: a live thread registry (`{ dev, threads }`) instead of the static thread declarations.
- `--starter <name>`: the application name.
- `--state <file>`: the unresolved tests (default: `runtime/selftest-affected/state.json`).
- `--baseline-resources <file>` and `--resources <file>`: report changed instance data. Give both; see [Resource snapshots](#resource-snapshots).
- `--formats <file>`: format evidence for `--inspect resources`.

### Unresolved tests

Before the first request, the command writes each planned test to the state file as interrupted. When a test fails or has no valid result, its module stays unresolved, and the next run selects all its tests again.

The module is resolved when each of its required tests passed on each thread where it must run. A skip resolves nothing. So the first failure also puts the tests of the module into the file that did not pass in that run: those that were not sent and those that skipped themselves. Each test leaves the file as follows:

| Test | Leaves the file |
|---|---|
| failed, interrupted, not sent, or skipped itself beside a failure | It passes on that thread. |
| no request can reach it any more (removed, its migration is complete, another role or thread) | A run sends all other tests of its module and each one passes. |

A filter, `--skip-heavy`, a skip, a reply without results and a killed run remove nothing. While an entry stays, each run that passes otherwise exits `7`.

A test of the file that now always skips itself, whether it failed or was only interrupted, cannot pass here. Run it where it does not skip itself. If that is impossible, run `verify.sh` with success, then delete the state file. Do this only when no other affected run is active.

Two runs can overlap. Each one writes and removes only its own entries and those that its plan held.

A module passed (`execution.modules`) only when each of its required tests passed on each thread where it must run.

### Replies

Each thread gets one request with its exact keys. The runner in the thread keeps its order, serial barriers, deadlines and orphan rules. The command compares the reply with the plan. A missing, repeated or unplanned key, a summary that does not match the result lines, a closing line that is missing, repeated or does not agree with the exit code, and a nonzero exit without a failed test are problems. With a problem no pass of that thread counts.

Immediately before the first request, the command reads the candidate, the receipt and the process identity of each service again. A difference stops it before any test. It reads the receipt and the services again after the last test. A difference there makes the results unusable.

On `INT`, `TERM` and `HUP` the command tells the thread to start no further test, waits until the running tests ended and cleaned up, and exits `1`. Do not use `KILL`: the tests go on without the command.

### Registrations that a service does not have

The plan compares the source with the registrations of each running service. `skipped` names each test that no request can reach, and each heavy test that is left out, with its `rule`:

| Rule | Reason |
|---|---|
| `task-thread`, `manual-thread` | These threads are never asked. |
| `once` | The test runs on the thread that represents its role. |
| `pending-migration` | The migration is complete, so its test is not registered. Without its service, the plan counts every migration test as this. |
| `heavy` | `--skip-heavy`. |
| `filter` | A selected heavy test that the filter leaves out. |
| `runner-policy` | The runner skips it here, for example an `external` test on an ephemeral instance. |

Every other difference makes the plan `incomplete`.

## JSON interface

With `--json`, standard output holds one `selftest-affected/v1` document, also after a failure:

| Field | Content |
|---|---|
| `schema` | `selftest-affected/v1`. A changed or removed field gets a new version. |
| `exitCode`, `outcome` | The exit code and its name, see [Exit codes](#exit-codes). |
| `error` | One text, or null. For `missing-service` it names each service. |
| `plan` | `selftest-plan/v2`, or null when no plan could be made. |
| `execution` | Null with `--plan`. |

The request is the command line. `plan.request` repeats `full`, `skipHeavy`, `extra` and `filters`.

| Field of `plan` | Content |
|---|---|
| `digest` | SHA-256 of the other fields. |
| `status` | What the selection is: `empty` (no change was found and nothing is unresolved, also nothing that a filter leaves out; only the guards run), `selected`, `full`, `filter-empty` or `incomplete`. A missing service does not change it: read `outcome` and `missingServices`. |
| `identity` | `baselineDigest`, `candidateDigest`, `receiptSha256`, `mode` and `services` (process identity for each required thread, or null when it does not answer). |
| `incompleteReasons`, `missingServices`, `fallbacks` | Why the plan is incomplete, which services do not answer, why it is full. |
| `change` | `files` and `documents` (counts of changed files and of `*.md` files), `documentationOnly`, `core` (changed, or null when the plan is full), `uncovered` and `data`. |
| `modules.<collection>/<module>` | `decision`, `reasons` and `tests` (registrations that a request can reach). The decision is `run`, `part` (only single tests; `notSent` has the others), `filtered` (the filter leaves out all its tests), `valid` (left out), `no-tests` or `outside` (not under check). |
| `byThread.<thread>` | The exact keys to send. |
| `selected`, `skipped` | One entry for each test, with `reasonCode` and `reason`, or `rule` and `reason`. A filter hides no skip. |
| `unresolved` | The unresolved tests of earlier runs: `thread`, `key`, `module`, `outcome`, `run` (which run wrote it) and `gone` (no request can reach it). |
| `summary` | Counts of registrations: `registered` is the sum of `selected`, `skipped`, `filteredOut` (other tests that the filter leaves out) and `notRequired`. |
| `canIssueFullProof` | Always false. |

| Field of `execution` | Content |
|---|---|
| `requests` | The number of requests that run tests. |
| `passed`, `failed`, `interrupted`, `skipped` | The count of the passes; the other tests with their reason. |
| `problems` | What is wrong with the reply of a thread. |
| `results` | `{ thread, key, module, outcome, reason, ms }` for each test. `reason` is the note of a pass. |
| `modules` | `{ passed, required, dispatched }`. |
| `unresolved` | The tests that stay for the next run. |

**To verify that a plan still applies**, run the same command with `--plan --json` again and compare `plan.digest`. An equal digest means the same baseline, candidate, receipt, service processes, stored results, unresolved tests and keys. The execution answers with its own plan: compare its `digest` with the previewed one. There is no replay of a saved plan. The command makes the plan again and checks it before the first request.

## Exit codes

| Code | `outcome` | Meaning |
|---|---|---|
| `0` | `passed`, `planned` | Each sent test passed or was skipped with its reason, also for an `empty` plan. With `--plan`: the plan is usable and its services run. Read `plan.status` for `empty`, `selected` or `full`. |
| `1` | `failed`, `interrupted` | A test failed, a reply is not valid, or the run was cancelled. Also an incomplete `--inspect` result. |
| `2` | `usage` | Invalid arguments. |
| `3` | `filter-empty` | The filter matches no test of the plan. A missing service (`5`) comes first. |
| `4` | `incomplete` | The plan is incomplete: an unknown test population, an unexplained difference from the running services, an `--extra` that names nothing, or an unreadable registry. |
| `5` | `missing-service` | A required service does not answer or is not ready, also with `--plan`. The plan is in the answer. |
| `6` | `stale` | The candidate, the receipt or a service process changed after the plan was made. Run the command again. |
| `7` | `unresolved` | Each sent test passed, but an earlier failure or interruption still has no pass, for example because of a filter, `--skip-heavy` or a test that skipped itself. The plan of such a run is never `empty`. |

## Release proof

`--plan` changes no proof, state, stored result or baseline. An affected run never writes `tested-release.sha256`. It moves an existing proof aside before the first request. It moves the same file back only when the run exits `0` and the state file has no entry of any run. After a failure, an interruption, a kill or exit `7` the proof is gone. The start of another affected run or of a full sweep ends a proof that a run holds aside. So two affected runs that overlap always cost the proof, also when both pass: run `verify.sh` again. A standalone full sweep (`tests.sh` or `tests.sh --full`) invalidates previous evidence. Only `verify.sh` issues a release proof after the full suite, log scans and restart checks succeed.

## Offline Verification

```bash
node @boilerplate/tooling/test-selftest-inventory-graph.mjs
node @boilerplate/tooling/test-selftest-population.mjs
node @boilerplate/tooling/test-selftest-loader-forms.mjs
node @boilerplate/tooling/test-selftest-unknown-population.mjs
node @boilerplate/tooling/test-selftest-resources-plan.mjs
node @boilerplate/tooling/test-selftest-resource-evidence.mjs
node @boilerplate/tooling/test-selftest-resource-readers.mjs
node @boilerplate/tooling/test-selftest-affected-plan.mjs
node @boilerplate/tooling/test-selftest-affected-request.mjs
node @boilerplate/tooling/test-selftest-affected-run.mjs
node @boilerplate/tooling/test-selftest-affected-state.mjs
```

`selftest-cli/incremental-selftests-offline` and, for the last four, `selftest-cli/affected-selftests-offline` and `selftest-cli/affected-state-offline` run these tests on the worker of a deployment. `selftest-cli/static-inventory-agreement` runs on every thread and compares the static inventory with the registrations of that thread. Its note gives both counts.
