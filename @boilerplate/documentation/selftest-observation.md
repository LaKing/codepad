# Selftest Observation

This document specifies the runtime observation of selftests (Selftests 05). An observed run records, for each test, which framework calls, hooks and database reads the test made. A record adds evidence to the static selection of [Incremental Selftests](incremental-selftests.md). It never removes a test from a selection and never authorizes the reuse of a result.

## Run an observation

Observation is off unless a run asks for it. Do these steps on a development deployment, not in the source container:

```bash
mkdir -p runtime/temporary
: > runtime/temporary/observation.jsonl
bash @boilerplate/tooling/cli.sh @worker selftest <FILTER> --observe="$PWD/runtime/temporary/observation.jsonl"
node @boilerplate/tooling/selftest-observation-report.mjs --observation=runtime/temporary/observation.jsonl
```

-   `--observe` takes an absolute path only: the thread, and not the shell, opens the file. A relative path is refused.
-   The file must exist, be empty and be in `runtime/`. The command writes it after the last test ended.
-   `--progress` must name a different file. The command refuses the same file before a test runs, also when one path is a symbolic or a hard link to the other. A progress line can hold the error text of a test, and a stream must not.
-   One process holds one observation at a time. A second one is refused.
-   A production thread refuses an observation, because the observation changes listener methods of the whole thread.
-   A refusal, or a stream that could not be written, is the result `FAIL (observe)`.

**Safe disabling:** omit `--observe`. There is no setting to reset. The end of the run restores the listener methods, also after a failure. Without an observation, each framework seam only reads that `ß.selftest.observer.active` is `null`.

## What a record proves

| Status     | Meaning                                                                                                                                              |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `complete` | The record has no gap and no taint, and no other test body ran in the process. It proves only that the supported instrumentation saw the whole test. |
| `partial`  | The record has at least one gap: something happened that it does not hold.                                                                           |
| `tainted`  | The record has at least one taint: the trace is not a reliable account of the test. Its calls can still widen a selection.                           |

-   `complete` does not say that all inputs are known. The classes in `unobserved` leave no trace, so each record lists them.
-   `complete` is rare. In a run of two or more tests each record has the gap `shared-process`. On a development deployment the boot tests run first in the same process, so a later run has the gap too.

## Stream format (`selftest-observation/v1`)

A stream is a text file with one JSON object on each line: one `run` line, one `observation` line for each test body that started, one `unattributed` line for each different call that belongs to nobody, and one `end` line. The tables of codes are in `@boilerplate-loaders/selftest/include/observationRecord.mjs`.

| Line           | Fields                                                                                                                                           |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `run`          | `schema`, `id`, `application`, `thread`, `attempt: { process, run }`. `process` is a random name of the process; `run` counts its observed runs. |
| `observation`  | See the next table.                                                                                                                              |
| `unattributed` | See [Calls that belong to nobody](#calls-that-belong-to-nobody). These lines follow the last `observation` line.                                 |
| `end`          | `id` of the run, `records`: the number of `observation` lines, `unattributed`: the number of `unattributed` lines.                               |

| Field of `observation` | Content                                                                                                                         |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `id`                   | `<run id>/<n>`, unique in all streams.                                                                                          |
| `key`                  | `<module>/<name>` of the test, as in `selftest-inventory/v1`.                                                                   |
| `source`               | Path of the test file, as in `selftest-snapshot/v1`. `null` for a body that is not a file of a module.                          |
| `status`               | `complete`, `partial` or `tainted`. It follows from `gaps` and `taints`.                                                        |
| `process`              | `{ earlier, during }`: other test bodies that this process started before the test, and from then until the observation closed. |
| `edges`                | `{ kind, target, name?, thread?, count, sites }`. See [Calls](#calls).                                                          |
| `fixtures`             | `{ id, origin, version, content }` for each tracked fixture. See [Fixtures](#fixtures).                                         |
| `resources`            | `{ resource, fingerprint, unavailable? }` for each resource that the test read, wrote or tracked a fixture in.                  |
| `reads`                | `{ resource, operation, membership, count }`. See [Reads](#reads).                                                              |
| `writes`               | `{ resource, operation, count }`.                                                                                               |
| `gaps`                 | `{ code, count }`.                                                                                                              |
| `taints`               | `{ code, count, open? }`. `open` is given for `outstanding-work`: the open resource types with their numbers.                   |
| `unobserved`           | The classes of inputs that leave no trace.                                                                                      |

### Calls

| `kind` | `target` |
| --- | --- |
| `fun`, `run`, `store`, `aid` | The called file `<collection>/<module>/<loader>/<file>`. |
| `rpc` | The handler file. `thread` is given when the call went to another thread. |
| `hook` | The handler file, with the hook in `name`. A handler without a module is `unregistered-handler`. |
| `ingress`, `exports`, `resolve` | The module `<collection>/<module>` that a lookup by name found, or `unresolved:<n>`. The name that was not found is not written, because it can hold any text. |

`sites` holds at most 8 places `<file>:<line>` that made the call. `unknown` means that the nearest caller is not a file of a module.

### Calls that belong to nobody

An `unattributed` line is a call that the rules in [Attribution](#attribution) give to no test. It is not in a record, so no reader can take it for a call of that test. The code in each record that it flagged keeps that record uncertain.

| Field | Content |
| --- | --- |
| `code` | The rule that gave the call to nobody: `unattributed-calls`, `context-conflict`, `foreign-listener`, `nested-run` or `late-work`. |
| `kind`, `target`, `name`, `thread`, `sites` | As in an edge. The database kinds are `read`, `write` and `fixture`, with the resource as the target and the operation in `name`. |
| `target: "unknown"` | The output policy does not let the name be written (a lookup without an answer, an unregistered collection), or the run made more than 5000 different calls of this kind. |
| `count` | How often the call was made. |
| `tests` | `{ id, count }` for each record that got `code` for the call. It names the tests that the call can concern. It does not state that one of them made it. When no test was open, these are the tests of the run that had ended. The list is empty only when the run has no such record. |

### Fixtures

A fixture is a record that the test registered with `ß.selftest.fixtures()`. Its logical identity is `tracked:<resource>#<n>`: the n-th fixture that the test tracked in that resource. The real id is not written.

| Field | Content |
| --- | --- |
| `origin` | `{ test, ordinal }`: the test key and the position among all fixtures of the test. |
| `version.source` | Path of the test file that makes the fixture. |
| `version.sourceSha256` | SHA-256 of the bytes of that file: the same value as `files[<source>].sha256` in the `selftest-snapshot/v1` of the same tree. `null` when the file could not be read. |
| `version.format` | Format fingerprint of the collection: the same value as `resources["format:<database>/<collection>"].fingerprint` in `selftest-resources/v1`. `null` when it is unavailable. |
| `content` | Always `unversioned`. The version names the recipe of the fixture and not its values. A helper that the test file imports is not in the digest. |

Two records hold the same logical fixture version when `id`, `origin`, `version.sourceSha256` and `version.format` are equal and neither value is `null`.

### Resources

| Name                                   | Resource                                                                                   |
| -------------------------------------- | ------------------------------------------------------------------------------------------ |
| `format:<database>/<collection>`       | A registered collection.                                                                   |
| `contextual:<database>/<template>#<n>` | A collection made from a template. Its own name can hold the id of a record.               |
| `database:<database>`                  | An operation on a registered database and not on one collection.                           |
| `scratch:<n>`                          | A namespace that was not registered when the observation started. Its name is not written. |

`fingerprint` is `null` with a reason in `unavailable`: `unregistered`, `restricted`, `volatile` or `unreadable`.

### Reads

`membership` states which of the test's own fixtures a read returned (`present`) and which it proves absent (`absent`). `untracked` is the number of other rows. An empty result with `absent: ["tracked:…#1"]` is evidence: the test depends on that fixture not matching.

| Read | `present` | `absent` |
| --- | --- | --- |
| `find`, or `aggregate` with only `$match`, `$sort`, `$skip`, `$limit`, `$project`, `$addFields` | The returned fixtures | The others, when the result was read to its end, has no skip and is shorter than its limit |
| `findOne` | The returned fixture | All, only when nothing was returned |
| `countDocuments` | None | All, only when the count is 0 |
| Any other read | `null` | `null` |

What a read does not show is `null`, and `unavailable` gives the reason: `first-match-only`, `full-window`, `filtered-window`, `skipped-rows`, `not-read-to-end`, `not-consumed`, `count-only`, `identity-hidden`, `pipeline`, `other-context`, `operation` or `failed`.

**Handles.** A cursor, change stream or bulk builder can outlive the code that made it. The test that makes it has the read or write. Each other test that uses it has the read or write too, also when the handle was made before the run. Nobody then knows what each test saw, so every read of that handle has `unavailable: "other-context"`. Methods that only shape the handle (`sort`, `limit`, `project`, …) are no use of it.

## Gaps and taints

Each gap makes the record `partial`. Each taint makes it `tainted`, also when gaps are present.

| Gap                  | Cause                                                                                                                           | Status    |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------- | --------- |
| `unattributed-calls` | A call without a certain owner ran while the test was open or after the last test ended, or named the test in one carrier only. | `partial` |
| `context-conflict`   | The two carriers named two different tests.                                                                                     | `partial` |
| `foreign-listener`   | A dispatch ran a listener that another test registered. Its calls belong to no test.                                            | `partial` |
| `nested-run`         | The test ran another selftest registry. The calls of that run belong to no test of this one.                                    | `partial` |
| `cross-thread`       | The test called another thread. What that thread did is not in the record.                                                      | `partial` |
| `untracked-write`    | The test wrote to a resource in which it tracked no fixture.                                                                    | `partial` |
| `shared-process`     | Another test body ran in this process before the observation closed.                                                            | `partial` |
| `external:file`      | An asynchronous file operation.                                                                                                 | `partial` |
| `external:network`   | A socket, a server, a name lookup or an HTTP request.                                                                           | `partial` |
| `external:process`   | A child process or a pipe to one.                                                                                               | `partial` |
| `external:stream`    | An asynchronous write to an open stream.                                                                                        | `partial` |
| `external:worker`    | A worker thread or a message port.                                                                                              | `partial` |

| Taint | Cause | Status |
| --- | --- | --- |
| `timed-out` | The test exceeded its deadline. | `tainted` |
| `orphaned` | The body still ran when the observation closed. | `tainted` |
| `late-work` | Work of the test ran or made a call after the test had ended. One carrier that names the test is enough when the other one names none. | `tainted` |
| `outstanding-work` | A timer, promise, handle or listener of the test was still open when the observation closed. | `tainted` |
| `test-failed` | The test failed, so it can have stopped before its other calls. | `tainted` |
| `skipped` | The test skipped itself. | `tainted` |
| `fixtures-not-verified` | The removal of fixtures that the test tracked, or can have tracked, was not verified. `untrack()` gives up the check of a fixture. See [Cleanup](#attribution). | `tainted` |
| `fixture-cleanup-failed` | A `presweep()`, `verify()` or `conclude()` reported a failure or threw, also for a tracker that only has markers. | `tainted` |
| `edge-limit` | The test made more than 5000 different calls or 5000 reads. | `tainted` |
| `observer-error` | The observation itself failed. | `tainted` |
| `incomplete-stream` | Only from the reader: the stream has no valid end, so the run can have stopped. | `tainted` |
| `invalid-stream` | Only from the reader: the stream breaks a rule of the schema. | `tainted` |

## Inputs that no seam sees

Each record lists these classes in `unobserved`. A consumer must prove each of them in another way.

| Class | Not seen |
| --- | --- |
| `factory-call` | A call of a global factory, for example `ß.<name>()`. |
| `module-export` | A member that the test uses of a module it already holds, and the lookup functions of the module manager that no `ingress`, `exports` or `resolve` edge records. |
| `relative-import` | A file that an observed file imports. The static graph holds these edges. |
| `direct-hook-dispatch` | A handler that code calls itself from the hook registry. |
| `shared-state` | Callbacks, caches and unfinished work in the memory of the process. |
| `file-read` | A synchronous read of a file. |
| `environment`, `config` | Environment variables and configuration values. |
| `clock`, `random` | The time and random values. |
| `process-sync` | A synchronous child process. |

## Attribution

Two carriers name the running test: a frame that only the observer sets, around the test body, and `logTest` on `ß.context`. One carrier alone can be wrong, so a call belongs to a test only when both agree. The rules apply in this order:

1. The frame belongs to an earlier observation: the call belongs to nobody. Each open test and the test in `logTest` get `unattributed-calls`.
2. The frame is that of a dispatch that reached a listener of another test, or of a test body of another registry: the call belongs to nobody. Each test in the frame gets `foreign-listener` or `nested-run`. When none of them is in this run, each open test gets `unattributed-calls`.
3. One carrier, or both, name no test: the call belongs to nobody. Each open test and the named test get `unattributed-calls`.
4. The carriers name different tests: the call belongs to nobody. Both tests get `context-conflict`.
5. Both name a test that has ended: the call belongs to nobody. The test gets `late-work`.
6. Both name a test that is open: the call belongs to it.

When no test is open, "each open test" in these rules means each test of the run that has ended: the call can be late work of any of them. When rule 3 applies and only `logTest` names a test, and that test has ended, it gets `late-work` too.

A call never goes to the next test because the test that started it has ended.

**Cleanup** does not depend on attribution. A fixture belongs to a test only when the call that tracks it does. The check of its removal is owed by each test that the rules above name for this call:

| The fixture was tracked                                          | Tests that owe the check                                              |
| ---------------------------------------------------------------- | --------------------------------------------------------------------- |
| By a call that belongs to a test, also one that has ended        | This test                                                             |
| In a nested registry, at any depth and with any key              | The test of this run around it                                        |
| In a dispatch that reached a listener of another test            | Each test of the dispatch. It can be work of any of them.             |
| While the carriers name different tests                          | Both tests                                                            |
| While a carrier names no test, or in the frame of an earlier run | Each open test and the named one. Nothing shows which of them it was. |

-   A finished `verify()` or `conclude()` of the same tracker settles the check for all of them, wherever it runs. It gives no taint.
-   A missing check or an `untrack()` gives all of them `fixtures-not-verified`. A failed check gives `fixture-cleanup-failed` to them and to the test that runs it. For a tracker that only has markers, the tests are those that the rules name for the place of the check.
-   The fixture and the calls stay unattributed: they are in lines of the kind `unattributed` and in no record.
-   When both carriers name no test and one test is open, a test that ended before is not in the list, although it can be the author. Its record is not `complete`, because it has `shared-process`.

**Driver calls** run outside the frame of the test. A pooled connection therefore does not count as open work of the test that opened it. This includes `close()` of a cursor and a `for await` loop that is left early.

**Kept contexts.** A function that is bound to its context (`AsyncResource.bind()`, `AsyncLocalStorage.snapshot()`) or an `AsyncResource` can run later, so it is open work until it ends. Node.js ends it only at `emitDestroy()` or when the garbage collector finds it. Code that keeps such a context for one later call must use an `AsyncResource` and call `emitDestroy()` after that call. Otherwise the test gets `outstanding-work` with `custom` in `open`, although the work is done. The write notifications of the `database` module do this. A notification that still waits for its thread stays open work.

**Listeners.** While an observation is open, the methods of `EventEmitter` and `EventTarget` that register and dispatch store and compare the test of each listener. No listener is wrapped or replaced: arguments, `this`, order, `listeners()`, removal and thrown errors stay as they are.

-   The original method runs exactly once for each call, also when the account of the observer throws. The error does not reach the caller. Each record that the run has started gets `observer-error`.
-   The step that closes the observation restores the methods in its `finally` block. If other code replaced a method meanwhile, the observer's version stays inside it and does nothing.
-   A listener keeps its owner after the observation closed. When a later observed run emits on the same emitter, its test gets `foreign-listener` and not the call.
-   A listener that is removed has no owner any more. A test that registers the same function again owns it alone.
-   A listener that no test registered belongs to the code that dispatches. This includes a listener that left-over work of a test registers between two observed runs, when the methods are those of Node.js. The gap `shared-process` covers it.

**Nested registries.** A test can run another registry, and its test can have the same key. The frame tells them apart, so a call of the inner body is never an edge of the outer test. What the inner test leaves behind keeps this origin:

| Left by the inner test | Result |
| --- | --- |
| A listener | The inner test is its own owner. When the outer test or a later run emits, the dispatch is a mixed one: `foreign-listener`, and the calls belong to nobody. |
| A timer or promise | Its callback runs in the frame of the inner test: `nested-run`, and its calls belong to nobody. |
| A cursor or another database handle | The use by the outer test is a read or write of the outer test, with `unavailable: "other-context"`. |
| A plain function in shared memory | Nothing shows its origin. This is the limit below. |

The outer test has the open work of the inner one: `outstanding-work` for what is still open at the end, and `late-work` for a callback after the outer test ended. A nested run that leaves nothing gives no taint, because the runner settles its own promises. The record is still `partial`. Fixtures that the inner test tracked are no fixtures of the outer one, but the outer test owes the check of their removal (see **Cleanup** above).

**Late work.** A callback of a test that runs after the test ended gives `late-work`, also when it makes no call. After the last test the run waits at most `settleMs` (default 200 ms) for open work. Then it decides the gaps and taints and writes the stream. No record changes after that.

**Work outside every frame.** Code that runs in no frame and names no test can be the work of the thread itself. Its calls give the gaps above. A timer or promise that it only starts, without a call, leaves no trace and is not counted as open work.

**Shared memory is the limit.** Test A can put a callback in an array, and test B can call it directly. Nothing links that callback to A, so the observer cannot trace it to its author. The call is an observation of B, because the execution of B reached that file. Neither record is `complete`: both have `shared-process`. Work in a batch or promise that two tests share is the same case. To exclude it, run one test in one process.

## What is not written

A stream holds paths of source files, module and collection names, test keys, codes, numbers and digests. It does not hold arguments, results, filters, rows, real ids, event names, error texts, URLs, file names outside modules or names of unregistered collections. An asynchronous resource type that Node.js does not define is written as `custom`.

## Public interface

Consumers (Selftests 04 and 06) use only the interfaces in this section.

### Runner

`ß.selftest.run({ observe: { onRecord, settleMs } })` calls `onRecord(line)` with each line as an object, in order, after the last test ended. `settleMs` is optional. `ß.selftest.features` holds `observe`. CLI: `selftest [FILTER...] --observe=FILE`, with FILE as an absolute path to an empty file in `runtime/` that is not the file of `--progress`.

### Reader: `@boilerplate/tooling/selftest-observation.mjs`

| Export | Answer |
| --- | --- |
| `readObservations(text)` | `{ final, reason, run, records, unattributed }`. Each record also has `application`, `thread` and `attempt` of its run. Each entry of `unattributed` has the fields of its line; `thread` is there the thread of the run, and `calledThread` the one that was called. |
| `isInstrumentationComplete(record)` | `true` only for a `complete` record that `readObservations` took from a final stream. |
| `missingProof(record, provenClasses)` | The sorted list of what still has no independent proof. A list that is not empty means: do not reuse a result. |
| `unionObservations(records)` | One entry for each thread and test: `{ thread, key, records, status, codes, edges, resources }` over all given runs. `status` is the worst one. |
| `mergeObservedImpact({ impact, observations, changes, inventory })` | A `selftest-observed-impact/v1` document. See [Merge with a static result](#merge-with-a-static-result). |
| `GAPS`, `TAINTS` | Each code with its cause. |
| `UNOBSERVED`, `OBSERVATION_SCHEMA`, `OBSERVED_IMPACT_SCHEMA` | The classes and the schema names. |

`missingProof` returns these entries. `provenClasses` removes an entry by its full text or by the part before its first colon.

| Entry                                 | Meaning                                                                       | Can be proven elsewhere |
| ------------------------------------- | ----------------------------------------------------------------------------- | ----------------------- |
| A class of `unobserved`               | The input leaves no trace.                                                    | Yes                     |
| `fixture-content:<fixture>`           | The values of the fixture have no version.                                    | Yes                     |
| `version:<fixture or resource>`       | A digest or fingerprint is missing.                                           | Yes                     |
| `membership:<resource>`               | A read does not show which fixtures it returned or excluded.                  | Yes                     |
| `untracked-rows:<resource>`           | A read returned rows that the test did not track, or their number is unknown. | Yes                     |
| `absent-target:<kind>:unresolved:<n>` | A name was not found. Another tree can have it.                               | Yes                     |
| `gap:<code>`, `taint:<code>`          | The record is not whole.                                                      | No                      |
| `observation`                         | There is no record, or it is not from a final stream.                         | No                      |

### Use a finalized trace

1. Read the file with `readObservations`. Continue only when `final` is `true`.
2. When `final` is `false`, each record has the taint `incomplete-stream` or `invalid-stream`. Read the file again after the run ended, or treat the records as missing.
3. Use `isInstrumentationComplete` and then `missingProof`. Do not read `status` alone.
4. Do not wait for corrections. Late work is decided before the first line is written, so this schema has no amendments. A line after `end`, or a record id that occurs twice, makes the stream invalid.

### Example

One test alone in its process, with one tracked fixture. The second read is empty (long values are shortened here):

```json
{"schema":"selftest-observation/v1","line":"run","id":"worker-5ae60c75-1","application":"AppOne","thread":"worker","attempt":{"process":"5ae60c75","run":1}}
{"line":"observation","id":"worker-5ae60c75-1/1","key":"m/a","source":"x-modules/m/selftest@worker/a.mjs","status":"complete","process":{"earlier":0,"during":0},"edges":[{"kind":"fun","target":"x-modules/m/fun/pure.mjs","count":1,"sites":["x-modules/m/run/load.mjs:3"]},{"kind":"run","target":"x-modules/m/run/load.mjs","count":1,"sites":["x-modules/m/selftest@worker/a.mjs:12"]}],"fixtures":[{"id":"tracked:tester/fixtures#1","origin":{"test":"m/a","ordinal":1},"version":{"source":"x-modules/m/selftest@worker/a.mjs","sourceSha256":"883d94d7…","format":"sha256:5b0c…"},"content":"unversioned"}],"resources":[{"resource":"format:tester/fixtures","fingerprint":"sha256:5b0c…"}],"reads":[{"resource":"format:tester/fixtures","operation":"find","membership":{"present":["tracked:tester/fixtures#1"],"untracked":0,"absent":[]},"count":1},{"resource":"format:tester/fixtures","operation":"find","membership":{"present":[],"untracked":0,"absent":["tracked:tester/fixtures#1"]},"count":1}],"writes":[{"resource":"format:tester/fixtures","operation":"deleteMany","count":1},{"resource":"format:tester/fixtures","operation":"insertOne","count":1}],"gaps":[],"taints":[],"unobserved":["factory-call","module-export","relative-import","direct-hook-dispatch","shared-state","file-read","environment","config","clock","random","process-sync"]}
{"line":"end","id":"worker-5ae60c75-1","records":1,"unattributed":0}
```

In a process that ran five other test bodies, the same test has `"status":"partial"`, `"process":{"earlier":4,"during":1}` and `"gaps":[{"code":"shared-process","count":5}]`.

### Tell a clean test from one with an external input

Three tests, each alone in its process (`@boilerplate/tooling/test-selftest-observation-alone.mjs`):

| Test | Record | What a reader sees |
| --- | --- | --- |
| Clean: the example above | `complete` | `missingProof` is empty only when each class and the fixture content are proven elsewhere. |
| The same, with a child process | `partial`, gap `external:process` | The record differs. `gap:external:process` stays in `missingProof`. |
| The same, with a synchronous read of a file without a version | `complete` | The record is the same as the clean one. Only `file-read` in `missingProof` shows that this input is not excluded. |

The third row is the reason for `unobserved`: a consumer that looks only at `complete` cannot see the difference.

## Merge with a static result

`mergeObservedImpact` reads a public `selftest-code-impact/v1` document, the `changes` of a `selftest-diff/v1`, a `selftest-inventory/v1` and the records. It does not change the static document.

-   Each static entry in `selected` keeps its reason and path. Each entry in `fallbacks` stays. `mode` can only widen. `full` stays `full`.
-   The static `uncertainties` stay unchanged, in their order, at the start of `uncertainties`. The entries of the observation follow. `summary.uncertaintyCount` counts both.
-   `staticResult` holds each other field of the static document as it was given: its `uncertainties`, `mode`, `summary` and any field that this reader does not know. Use it to tell static entries from those of the observation. It is `null` for a document of an unknown schema.
-   `uncertainties` is optional. When it is there and is no list of entries with a text `code`, the result gets `mode: "full"`, and the fallback and the uncertainty `malformed-static-uncertainties`. The entries that can be read stay. Such a document never reads as one without uncertainties.
-   A test is added when it was observed to reach the change: `observed-changed-file`, `observed-changed-module` (a module whose non-test code changed) or `observed-impact-path` (a file on a static impact path).
-   Each registered test that nothing selected gets one more entry in `uncertainties`: `missing-observation`, `partial-observation`, `tainted-observation`, or `observed-closure-unknown` for a `complete` record. `unregistered-observation` names a record without a test in the inventory.
-   A static document of an unknown schema gives `mode: "full"` with the fallback `unknown-impact-schema`.
-   `authorizesReuse` is always `false`.

**Uncertainty stays uncertainty.** One run takes one branch, so a dependency that was not observed can still exist. The union of several runs finds more dependencies and never proves that one is absent.

## Static against runtime

`selftest-observation-report.mjs --observation=FILE [--baseline=FILE] [--root=DIR]` compares a stream with the static selection. It prints one `selftest-observation-report/v1` document and runs no test. `--baseline` takes a `selftest-snapshot/v1` file. Exit code `2` means that an input could not be read.

The report stands on the public `selftest-code-impact/v1` document: `mode`, `selected[].path`, `reasonCode`, `fallbacks` and the optional `uncertainties`. It computes one for a change of each of the 10 files that the tests called most, and of each of the 10 that calls of nobody reached most.

| Field | Content |
| --- | --- |
| `impacts` | One entry for each of these files: `{ seed, mode, selected, tests, reasonCodes, fallbacks, uncertainties }`. `tests` is how many tests would run: all registered ones for `full`. `uncertainties` that cannot be read add the entry `malformed-static-uncertainties`. |
| `expansions` | What made the selections large, the cause with the most tests first: `{ cause, edge, tests, seeds, lines?, observed? }`. |
| `unattributed.calls` | The calls that belong to nobody, the one whose target has the largest static selection first, then by `count`. `expansion.tests` is `null` when no selection is known for the target. |
| `unattributed.tests` | The records that such calls flagged: `{ record, thread, key, calls, codes }`, the one with the most calls first. |
| `openEdges` | Each open edge with its `file`, `line`, `scope` and `reason`, and what was `observed`. `null` when it is unknown. |
| `needsContract` | The open edges that widened a selection. The source at this place must state which targets it can reach. |
| `observedWithoutStatic` | Observed calls for which the static graph has no edge. `null` when it is unknown. |
| `missingCoverage` | `{ detail, reason }` for each part of the static side that this report could not use. |
| `missingInputs` | `missing-input`: a baseline or earlier configuration that the request did not give. No code change removes it. |
| `stream`, `summary`, `otherUncertainties` | Whether the stream was final, the numbers, and the other uncertainties of the diff. |

`expansions[].cause` is `open-edge` (a step `open:…` of a path), `open-dependency` (the reason code `open-dynamic-dependency` without such a step) or `fallback` (with its code in `edge`).

### Site detail is optional

The line of an open edge, its scope and the static edges of one file are not in the public document. `siteDetail(graph)` takes them from today's code graph. It checks the form of each entry: an open edge needs `file`, `line`, `scope` and `reason`, and the reverse edges are a map of lists whose entries have a text `from`. When a part is absent, empty or of another form, its fields are `null`, the label is `unknown`, and `missingCoverage` names the part: `open-edge-sites`, `static-edges` or `impact`. Do not read that as a tree without open dependencies. The rest of the report stays the same.

An analyzer that no longer has `graph.openEdges`, `graph.reverse` and `graph.inv.index` must give these answers to `compareObservations({ …, detail })`:

| Member of `detail`        | Answer                                                                                                                        |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `openEdges`               | `[{ file, line, scope, reason }]`, or `null`. `file + " open:" + scope + " (" + reason + ")"` is the step of the public path. |
| `inScope(scope, file)`    | Whether an open edge of this scope can reach the file. `null` together with `openEdges`.                                      |
| `hasStaticEdge(from, to)` | Whether the graph has an edge from the one file to the other, or `null`.                                                      |
| `missing`                 | `[{ detail, reason }]` for each member that is `null`.                                                                        |

### Labels

An open edge has the cause `unknown-dispatch-target`: the code computes the target. This is a property of the source and is separate from `missingInputs`. `observed.label` says what the run shows. Only a target in the scope of the edge counts. A line can make a second call, and its target is not an answer of the edge.

| Label          | Meaning                                                               |
| -------------- | --------------------------------------------------------------------- |
| `at-site`      | A call from this line reached the given targets.                      |
| `ambiguous`    | Another line of this file reached targets in the scope of the edge.   |
| `elsewhere`    | Only other files reached a target in the scope.                       |
| `not-observed` | No observed call has a target in the scope.                           |
| `unknown`      | The place of the open edge is not known, so nothing is said about it. |

Observed targets are an example for a contract and not its content. The edge stays open until its source states its targets. The report uses no list of names and has no exception for a module.

## Cost

| State | Cost |
| --- | --- |
| Off | One property check for each framework call, one counter for each test. The listener methods are those of Node.js. |
| On | One record in memory for each different call, one search of the call site for the first calls of a target, and a check of each registration and dispatch of an event in the whole thread. |

`database/observation-overhead` runs the same workload with the observation off and on, in turns. Its note gives the medians, the number of hook calls, handlers, reads and events, and the size of the stream. It has no limit to fail on, because the figures depend on the host. One result, on the worker of a staging instance on 2026-12-15 with Node.js 22.22.2: 200 hook calls with 14 handlers each, 200 `findOne` calls without a match and 20000 events with 1 listener took 311.6 ms with the observation off and 418.9 ms with it on (×1.34, medians of 7 rounds). The whole run, which also closes the observation and writes the stream, took 312.2 ms and 473.0 ms.

## Verification

```bash
node @boilerplate/tooling/test-selftest-observation.mjs
node @boilerplate/tooling/test-selftest-observation-merge.mjs
node @boilerplate/tooling/test-selftest-observation-report.mjs
node @boilerplate/tooling/test-selftest-observation-runtime.mjs
node @boilerplate/tooling/test-selftest-observation-listeners.mjs
node @boilerplate/tooling/test-selftest-observation-alone.mjs
node @boilerplate/tooling/test-selftest-observation-owners.mjs
node @boilerplate/tooling/test-selftest-observation-nested.mjs
node @boilerplate/tooling/test-selftest-observation-cleanup.mjs
node @boilerplate/tooling/test-selftest-observation-cli.mjs
```

`selftest-cli/incremental-selftests-offline` runs these tests on the worker of a deployment. `selftest-cli/observation-cli` runs the real command with and without `--observe`. `database/observation-reads` uses the real driver. `selftest-cli/observation-dispatch`, `observation-expansions` and `observation-open-edges` compare real tests with the static graph and give their results as notes. These files end in `@dev`: a production thread refuses an observation, so it does not load them. They are `serial`, and skip themselves when the run that holds them is observed.
