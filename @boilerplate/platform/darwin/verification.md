# Native macOS development for Boilerplate and D250

## Verification record, 2026-12-22

Use the [native macOS guide](README.md) for installation, commands and recovery.
The tested profile is a separate development checkout in the foreground. Stop DEMO before starting D250.
The shared adapters select the running kernel. Linux keeps its service account, systemd deployment and procfs implementation.

### Test environment

- Apple M5 Max, arm64, macOS 27.0.1 (26A434), Command Line Tools, native Node 22.23.3, npm 10.9.9.
- Boilerplate 0.18.24 and D250 version 1 from the working trees. Versions identify the base versions only.
- Private Bash 5.3, GNU coreutils 9.12, MongoDB 8.3.8, mongosh 2.14.1. The installer used an existing Node 22 and jq.
  A separate installation test used the fallback Node and jq packages. Both architectures passed the supplemental package download and integrity tests. Only arm64 ran.
- A clean user-owned checkout and disposable local fixtures. The test harness restricted server connections to loopback.
  The normal launcher does not enforce that outbound restriction. No live credentials or data were transferred to the Mac.
- One cold setup with an empty npm cache took 195 seconds for 44 dependency groups and 19 framework links.
  The measurement starts with the successful installer invocation, after fixing a download mirror timeout.
  A cached preparation took 28 seconds. Reusing the prepared groups took 3 seconds.
  The source transfer, Command Line Tools installation and browser installation are outside those times.
- A separate paired export included 9376 framework files, 2145 application files and 19 relative collection links.
  With the prepared tools and npm cache, the pair installed in 28 seconds. The D250 first boot took 48.763 seconds.
  The exported project passed all 42 live checks and all five Chrome scenarios.

### Native measurements

| Check | DEMO | D250 |
| --- | ---: | ---: |
| Required threads on first attempt | 9/9 | 13/13 |
| First boot to last required readiness signal | 26.362 s | 49.815 s |
| Example warm boot to the same signal | 6.502 s | 15.021 s |
| Warm launch to external readiness including checks | 7.825–7.990 s | 18.298–18.416 s |
| Project TCP listeners on 127.0.0.1 | 7/7 | 11/11 |
| Selected live selftests | 39 passed | 42 passed |
| Chrome browser scenarios | 3 passed | 5 passed |

The first two boot metrics use `startup.json` and the last required thread's first `ready-send` in `boot-phases.log`.
The external measurement starts with the launch command. It includes prerequisites, polling and database checks.
These are observations on one machine. No direct Linux speed comparison is valid with a different dataset and runner profile.

- Confirmed the proxy's certificate, login HTTP 200, admin HTTP 307, correct login origin and the D250 Engine.IO opening frame over verified WSS.
  An occupied 8443 selected 18443. A fixed 19443 also worked after a restart. Chrome reached the local login form without a custom resolver.
- Checked local authentication, administration, logout across tabs, upload and byte-for-byte download, the D250 landing page and the privacy notice.
  The browser reports had zero unexpected console errors, page errors and failed requests. The browser fixtures were removed.
- Exercised insert, lookup and removal in disposable database fixtures. The authenticated project database had no TCP listener.
  An assistant without a configured provider retained its limits and instructions. The configured provider case has a separate assertion.
- An empty D250 product catalog still produces two seed diagnostics for `inventory.operations:product` and `inventory.statuses:product`.
  Both reference audits and the inventory check passed. A populated catalog was outside the Mac run.
- Tested a duplicate start, interrupted boot, loss of the owned database, Ctrl+C and TERM.
  Four consecutive D250 lifecycle runs after the exit-state fix completed eight full boots and four interruptions after database startup.
  The registry and project database socket were empty at the end. The launcher leaves uncertain owners alone.
- The process probe tests an unreaped child. File tests cover directory replacement, symlink rejection and bounded descriptor reads.
  The lock fixtures cover concurrent readers, exclusive writers and owner exit. Preparation verifies native imports under each physical owner.

### Matched D250 startup on the two hosts

On 2026-12-22, a new development checkout on the Mac Studio installed with `./platform/darwin/install.sh --app ../app` in 188 seconds.
This included private tool preparation and an empty npm cache with native Node and jq already available.
The installer also passed `--check` from outside the framework directory. Installation time is separate from application startup.

Both hosts ran D250 with dependencies prepared, boot selftests off and a 0.5 GB MongoDB cache.
The first start used an empty project database and no compiled frontend output. Every restart used the same local data and all 13 prior builds.
The measurement runs from `startup.json` to the last of the 13 required threads' first `ready-send` events.
It excludes shell setup, readiness polling and HTTP probes. All required threads succeeded on their first attempt on every run.
The two known inventory references in the empty catalog were the only red log entries on either host.

- Mac Studio `m5-studio` used an Apple M5 Max, 18 cores, 64 GB, macOS 27.0.1 and Node 22.23.3. All four checks returned HTTP 200 on login and 307 on admin.
- Linux used an isolated development instance on a shared Intel Xeon Silver 4110 host with a 12 GiB memory limit, CPU quota of 16 cores and Node 22.22.2.
- All 11418 files common to both source snapshots were byte-identical. The Linux image also included three operator scripts and two planning documents.
  Its receipt at the start and end was `67849610df088d9ce1d75109d5974fae4f38313dc003fbf25e7a35551161bf1e`.

| Measurement | Mac Studio | Linux devstage | Linux time / Mac time | Time saved on Mac |
| --- | ---: | ---: | ---: | ---: |
| First start including 13 frontend builds | 51.174 s | 308.361 s | 6.03× | 257.187 s (83.4%) |
| Restart with 13 builds reused, median of three | 15.812 s | 91.096 s | 5.76× | 75.284 s (82.6%) |
| Vite build durations, 13 matching frontend and language pairs | 42.1 s | 263.4 s | 6.26× | 221.3 s (84.0%) |

Individual restarts in order took 15.812, 15.833 and 14.812 seconds on the Mac and 91.909, 88.134 and 91.096 seconds on Linux.
The Vite row sums the rounded per-build log durations. These builds are part of the first start.
The ratios describe these two machines and their load during this test. They do not measure an operating system effect or request throughput.
The earlier Linux measurement with a staged database used different starting conditions and is excluded here.

### Timed D250 checks on the Mac Studio

A subsequent export on 2026-12-22 contained 9355 framework and 1866 application files. The first attempt stopped after 41 passes because the return case was absent.
The revised `service/fox-bridge-carrier` filter ran the base check and will also select `service/fox-bridge-carrier-return` where present.

Both runs used `macos.sh start`, `ready --wait 180`, `doctor`, `selftest`, `browser` and a clean TERM shutdown in that order.
The clock started before launching the shell. Readiness includes prerequisites, polling and the authenticated database check.
Both runs passed 42 live tests and five sequential Chrome scenarios without browser errors or failed requests. Both stopped cleanly.

| Step | First run, 13 builds | Repeat, 13 builds reused |
| --- | ---: | ---: |
| Launch to external readiness | 51.511 s | 21.185 s |
| Doctor | 1.007 s | 0.956 s |
| Native selftests | 27.281 s | 27.927 s |
| Chrome scenarios | 52.090 s | 51.581 s |
| Stop | 1.649 s | 1.597 s |
| Total wall time | 133.538 s | 103.245 s |

After the repeat, `macos.sh cycle` took 47.007 seconds for two starts, a duplicate refusal, an interruption and shutdown checks. Together they took 150.252 seconds.
A clean installation took 187 seconds separately. With the first run, allow about 5 minutes 21 seconds excluding source transfer and system prerequisites.

### D250 full service selftests on the Mac Studio

A separate private D250 instance started with an empty database, prepared dependencies, no frontend builds, `BOILERPLATE_INSTANCE=ephemeral`,
`boot: false` and `testerOnly: true`. The tester finished before the live sweep. The application could connect only to loopback.
All 13 required services became ready on their first attempts with 13 fresh builds. This timing excludes the separate browser and lifecycle tests.

| Phase | Wall time | Passed | Failed | Skipped |
| --- | ---: | ---: | ---: | ---: |
| Launch, readiness and tester task | 67.360 s | 28 | 0 | 1 |
| `bash @boilerplate/tooling/tests.sh --full` | 701.054 s | 2997 | 70 | 48 |
| Shutdown | 3.587 s | | | |
| Total | 772.001 s | 3025 | 70 | 49 |

The 13 live thread reports sum to 3115 results. The command's final line printed 3104.
The first PASS on each of the 11 failing threads had a leading terminal color sequence. The line counter missed those 11 passes.
Removing the color codes reproduced each thread's own counts. The worker alone took 484 seconds.
The live sweep exited with status 1. This was a local diagnostic run. It provides no release proof.

The 70 failures had 52 distinct test names. In 20 cases the file search used `grep -Z` and parsed NUL-delimited paths.
The system grep emitted newline delimiters on this Mac. Another 14 cases reported `EADDRNOTAVAIL` binding to additional loopback addresses.
Other failures include Linux deployment fixtures and missing instance data. A matched control would be needed to attribute all causes.

<details>
<summary>Failing test names by thread</summary>

The two shared search cases failed on admin, duma, fox, hangmaffia, hangmaffiasite, landingpage, login, mcp, share and technikusok.

| Thread | Failed checks |
| --- | --- |
| 10 services | `search-in-files/grep-literal-budget`, `search-in-files/relation-file-search` |
| admin | `tester@dev/relation-e2e-assign`, `tester@dev/relation-e2e-entry`, `tester@dev/relation-e2e-ids`, `tester@dev/relation-e2e-live` |
| admin | `tester@dev/relation-e2e-scale`, `tester@dev/relation-e2e-views-admin`, `tester@dev/relation-e2e-views`, `tester@dev/relation-e2e-writes` |
| fox | `tester@dev/fox-camera-delivery`, `tester@dev/fox-camera-isolation`, `tester@dev/fox-camera-operation`, `tester@dev/fox-capture-session` |
| fox | `tester@dev/fox-confirmation-declaration` |
| mcp | `database/definition-formula-recompute`, `mcp-principal/operator-supervision-route`, `mcp-principal/transport-actor` |
| mcp | `mcp-server/release-profile-mcp`, `tester@dev/relation-e2e-mcp`, `assets/fox-bridge-catalog` |
| share | `database-share/proxied-feed` |
| worker | `mail-assistant/proposal-approval`, `database/definition-size-guard`, `database/multilingual-sort`, `database-backup/database-backup-files-dedup` |
| worker | `databases/database-deletion`, `lint-footguns/fixture-lifecycle-policy`, `selftest-cli/stage-base-state-offline` |
| worker | `selftest-cli/stage-instance-offline`, `selftest-cli/stage-module-selftest-offline`, `selftest-cli/stage-reload-offline` |
| worker | `tester@dev/datastore-layout`, `tester@dev/dependencies-validate`, `tester@dev/install-instance-readability` |
| worker | `tester@dev/mongodb-binary-resolution`, `tester@dev/mongodb-cache-policy`, `tester@dev/mongodb-fixture-root`, `tester@dev/mongodb-ownership-gate` |
| worker | `tester@dev/mongodb-provision-socket-limit`, `tester@dev/mongodb-two-instances`, `tester@dev/offline-gates`, `tester@dev/operator-script-check` |
| worker | `tester@dev/project-root-marker`, `tester@dev/ready-check`, `tester@dev/release-image`, `tester@dev/suite-overrun`, `vite-hmr/source-generations` |
| worker | `assets/product-field-reconcile`, `assets/product-field-sources`, `migration/core-snapshot-and-lock` |
| worker | `2026-12-20-mail-pipeline-fields/mail-pipeline-fields` |

</details>

### Scope of the dependency audit

Run `node @boilerplate/tooling/audit-platform.mjs --app ../d250.hu-project --files` from the framework checkout.
Counts are a source snapshot. The audit includes comments, Linux implementations, adapters and test fixtures.
A match identifies a file to review. It does not imply a failed native boot.

| Tree | Files examined | Runtime matches | Tooling | Installation | Tests |
| --- | ---: | ---: | ---: | ---: | ---: |
| Framework | 5244 | 70 | 73 | 20 | 77 |
| D250 application | 1952 | 2 | 62 | 3 | 6 |

The application runtime matches are the FOX migration path in `D250.mjs` and a user-agent string in `asset-pricepoints`.
The host boundary covers process identity, groups, locks, descriptor access, Unix socket limits, local binding and database ownership.
GNU utilities used by the existing commands are private to the Mac checkout.

### Linux verification

Both working trees passed syntax checks, module names (202 framework modules and 236 D250 modules), scoped lint with zero errors and all 24 offline gates each.
The framework lint reported nine existing unused hook parameters. Vue compiled the landing page script, template and styles separately. All 20 shell files passed syntax checks.
ShellCheck reported the same four warnings on the original and modified launcher and readiness scripts. It found no new warnings or errors.
The launcher, exit, lock, socket and descriptor fixtures passed.

The first complete `./deploy-devstage.d250.hu.sh test` on an isolated instance reported 3169 tests on 13 threads and eight failures.
This was an earlier snapshot of the port. The boot checks and selftest sinks passed. The live test and log checks failed.
The failed run did not issue release proof. Its receipt was `e9a6b37f3fc58480f2a6d3f21b214703e58a0e89c711feba20ccacbaab8b8b13`.

| Failed Linux test | Observation on the full run | Separate native Mac run |
| --- | --- | --- |
| `database/definition-size-guard` | Reported 16528 KB against a 16384 KB limit | Same limit exceeded |
| `database/multilingual-sort` | The initial text `&en not a chunk` lost its prefix and last character | Same difference |
| `lint-footguns/fixture-lifecycle-policy` | 14 tests with writes and missing fixture classification | Same 14 files |
| `mail-assistant/proposal-approval` | The generated URL did not contain the expected proposal ID | Same assertion |
| `assets/auto-register-actions` | Five-second VM deadline | Passed in 280 ms |
| `coordination/loading-phase2-packing` | Three-minute deadline. 42 subsequent cases skipped | Passed in 9527 ms |
| `technikusok-mail/reply-all-redaction-load` | 13747 ms | Passed in 954 ms |
| `service/fox-bridge-carrier-return` | Five-second VM deadline | Passed in 1067 ms |

### Controlled Linux comparison

The first controlled pair of private development instances used the same application worktree and dependency manifests.
The control restored the earlier framework and application files that the port modified, including the original assistant seed.
It omitted the new host adapters and tests. The other ongoing development changes were common to both.
The ported instance included the final launcher and daemon fixes. The later paired source exporter was checked separately.
Diagnostic runs never issue release proof.

| Selected case | Control | With the port |
| --- | ---: | ---: |
| Size, multilingual text, fixture policy, proposal URL | Same four failures | Same four failures |
| Asset registration | VM timeout | Pass, 4580 ms |
| Loading phase 2 packing | Pass, 126460 ms | Pass, 110601 ms |
| Redaction load | Pass, 8661 ms | Failed at 10377 ms against 10000 ms |
| FOX carrier return | Pass, 12122 ms | Pass, 13063 ms |

The mail module was byte-identical across the two images. Running the unchanged load test in fresh Linux Node processes,
in control, port, port, control order, gave 6131, 5458, 5559 and 7095 ms. All four passed.
This leaves a timing failure in the live test. No test threshold or expected result was relaxed.
The control logged a provider error while seeding the asset assistant. The ported instance had no such error.

All 13 required services on the updated Linux instance signalled readiness on their first attempt.
The last signal came at 128.054 seconds on the shared host with a staged database.
All 54 targeted Linux checks passed, including authenticated database access, independent instances, credentials, lifecycle,
socket limits, dependency ownership, permissions, the application seed, login and file operations.

All 42 distinct coordination cases skipped after the earlier timeout passed when selected separately.
The original failing suite is still a failed run. These targeted results do not replace a successful full release check.

| Private diagnostic image | SHA-256 of the instance receipt at start and finish |
| --- | --- |
| Control | `a3b8f8c64b4713ae75fc3db9490cad71495bfcbc243adf4be5ab6d5cbdc4b826` |
| Ported | `879b57d86822a621aceec0c3613fd1e3eef7e9b3ffaef2ff489741e5060a10aa` |

The five selected Chromium scenarios also passed on a new private Linux instance at port 443.
They covered the landing page, privacy notice, admin login, logout across tabs and file handling.
All three browser fixtures were removed. The independent mail timing check failed on that instance.

Two further cold starts ran the mail check directly after readiness. The control took 6582 ms and the ported version took 12172 ms.
The last comparison ran the same unmodified test three times in succession on each of two new private instances.
The ported version passed at 9639, 8302 and 6333 ms. The control exceeded the limit at 14898 ms, then passed at 8712 and 5072 ms.
The variability occurs with both versions. These observations cannot isolate a speed difference caused by the platform changes.

The six controlled instances used the two diagnostic images above. The receipt and deployed file checks matched before and after each run.
The private release instance, six diagnostic instances, their uploads and the disposable Mac workspace were removed.
The shared devstage service was active at the last check. This work did not restart that service or activate a release.

### Limits and rollback

- Native development uses loopback, a self-signed certificate and a private MongoDB instance.
  A new Mac runner uses `boot: false`. Use the explicit selftest and browser commands. Keep existing runner settings.
- Intel runtime, production service management, launchd, unattended upgrades, production backup and restore, ZeroTier management, FOX migration,
  remote identity providers, outbound mail, payment and external AI integrations remain outside this verification.
- Stop the foreground launcher first. Check the registry and local database ownership. Preserve uncertain processes, sockets and data for diagnosis.
  The installer does not change system services, the Keychain or the Linux deployment. Return to the original checkout to leave the isolated Mac setup.
  Preserve local data and configuration if the temporary checkout becomes a development checkout.
- The Linux release command still requires its own successful verification. This record never authorizes a deployment.
