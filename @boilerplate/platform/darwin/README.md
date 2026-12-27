# Native macOS development

Run DEMO or D250 in the foreground on a Mac. Use a separate, user-owned source tree and a private development database.
The framework and the application use the same launcher and thread model as Linux.

The framework root has a relative link from `platform` to `@boilerplate/platform`.
If a transfer omitted the link, invoke `./@boilerplate/platform/darwin/install.sh` directly.
Resolve application arguments from the directory where you run the installer.

## Before the first start

- Install Apple's Command Line Tools. Check `xcrun --find clang` and `git --version`. Open a native terminal outside Rosetta.
- Use short physical paths such as `~/bp/v4` and `~/bp/d250`. Use ASCII letters, digits, periods, underscores and hyphens. Avoid spaces.
  Keep the physical project path within 53 bytes for the current thread names. Each Unix socket must fit in 103 bytes.
- Use an ordinary account. Start with clean checkouts and no inherited deployment settings.
  Keep `.env`, `config`, `secrets`, `datastore`, `runtime` and `node_modules` local to each instance.
  Never mount or start the Linux authoring tree. Never bring a production database or credentials to this environment.
- Allow HTTPS downloads during setup. The project needs at least 64000 open files for MongoDB.
  Use an installed Chrome or Chromium for the optional browser checks.
- Use one project at a time. Stop all applications that share this framework before preparation or upgrades.

## Transfer a working tree before a checkpoint

Run these commands in the framework Git checkout on the source host. Use a new destination. Omit `--app ../d250.hu-project` for DEMO alone.

```bash
mkdir -p runtime/temporary
node @boilerplate/tooling/export-macos.mjs runtime/temporary/native-source --app ../d250.hu-project
```

This creates `native-source/v4` and an optional `native-source/app` with relative framework links.
It reads the current sources, including visible new module code. It omits root instance settings, state, Git metadata, dependencies and FOX build output.
Review uncommitted code before copying it. The exporter cannot identify private material embedded in source text.
Transfer the directory as one unit and preserve links and executable bits. Use a new, short destination on the Mac.
The export runs locally and makes no network transfer. Keep the two directories together.

For a copy at `~/bp`, run the following in a Mac terminal.

```bash
cd ~/bp/v4
./platform/darwin/install.sh --app ../app
cd ../app
/bin/bash @boilerplate/platform/macos.sh start
```

For DEMO alone, stay in `~/bp/v4`, run `./platform/darwin/install.sh` and use the same start command.
The export is a snapshot. To repeat it, choose a new destination and keep the original development data separate.

## Install

In the physical framework checkout, choose the command for your source layout.

| Source layout | Command |
| --- | --- |
| Framework DEMO | `./platform/darwin/install.sh` |
| D250 source with absent or valid framework links | `./platform/darwin/install.sh --app ../d250` |
| Git application checkout with copied framework directories or old links | `./platform/darwin/install.sh --export-app ../d250-source ../d250` |
| Inspect an installed application without preparing it again | `./platform/darwin/install.sh --check --app ../d250` |
| Inspect the installed DEMO | `./platform/darwin/install.sh --check` |

The application command prepares dependencies for both owners. Run the separate DEMO command to create DEMO's local configuration and TLS files.
Use `/bin/bash ./platform/darwin/install.sh` if the source transfer did not retain the executable bit.
A check before installation reports missing tools or links. It can stop at the first unmet prerequisite.

Every application that is developed interactively has a `deployment-scope.json` in its Git repository, also when its own deploy script does not read it.
It names the linked framework collections, the application collections and the root files with exactly one `.mjs` entry. Track it in Git before the first export.
An application that links the framework also needs its own `frontend/package.json` and `frontend/package-lock.json` in Git. The installer refuses to prepare the shared framework frontend for it.
The export keeps a collection that links single modules as it is. It uses the framework's module where the application holds its own copy, and prints the name.

The installer reads `deployment-scope.json` and the framework collection list. It creates relative links for missing collections.
It preserves valid partial collections. It rejects mixed checkouts, conflicts and broken links. A failed link operation rolls back only its own links.
A later setup failure leaves the source in place. Correct the reported problem and rerun `--app`.

For an export, use a new directory outside the source checkout. The exporter reads the current worktree with Git.
It copies tracked application modules, the entry file, selected application metadata and frontend manifests.
It also includes new, visible module source files with extensions `.mjs`, `.js`, `.cjs`, `.vue`, `.css`, `.scss` or `.html` and a new `macos-checks.txt` or `include-climbs.allow.txt`.
Git ignores apply to new files. Review other new assets before exporting. A partial Git checkout or linked source file can cause a refusal.
The result is a snapshot. Later changes in the original application require a new export or edits to this copy.

### What changes on disk

1. The installer uses compatible native tools it finds, including Homebrew Node 26 when available.
   It downloads missing Node 26 with headers, jq, Bash 5.3, GNU coreutils, mongod and mongosh as needed.
   It checks the pinned SHA-256 values before use and checks the signatures of the MongoDB executables.
   It builds Bash and the required GNU utilities when the existing versions do not meet the requirements.
2. The framework stores private tools and compiled helpers under `runtime/platform`.
   No global package installation, service registration, hosts file edit or Keychain change is required.
3. Preparation runs the existing npm installation and reviewed scripts under the owner's exclusive dependency lock.
   For Darwin, `platform/darwin-packages.json` supplies omitted optional packages from the parent lock declarations.
   The supplemental install uses a temporary lock and verifies the native imports. The shared Linux lockfiles stay intact.
4. Each project gets its own runtime, self-signed TLS pair and, where composed, a local MCP token.
   Existing identities are preserved. An incompatible certificate stops the check. The installer does not grant MCP access to a user.
5. On a new Mac checkout, `config/selftest-runner.json` uses `boot: false`. Run the targeted tests explicitly.
   This keeps the Linux deployment suite out of local startup. Existing runner settings take precedence.
   Optional authoring profiles use a per-checkout directory under `~/Library/Application Support/Boilerplate`.

## Start, check and stop

In the chosen project directory, start the foreground launcher.

```bash
/bin/bash @boilerplate/platform/macos.sh start
```

Open the printed login URL. The default name is `login.bp.localhost`. Start with port 8443, then try 18443, 28443 and 38443 if busy.
An explicit `SERVER_PORT` selects a fixed port. For example, use `SERVER_PORT=19443 /bin/bash @boilerplate/platform/macos.sh start`.
The development proxy binds to loopback. A browser can warn about the self-signed certificate.
The launcher does not block outbound connections. Keep mail, payment, AI and network credentials out of this checkout.
Use the isolated browser fixtures to exercise administration. For a permanent local account, use the [first administrator procedure](../../../@users-modules/users/module.md#cli-elevate).
Keep all local accounts independent of live users.

In a second terminal in the same project, run the following commands.

```bash
/bin/bash @boilerplate/platform/macos.sh ready --wait 120
/bin/bash @boilerplate/platform/macos.sh doctor
/bin/bash @boilerplate/platform/macos.sh selftest
/bin/bash @boilerplate/platform/macos.sh browser
```

- `ready` proves essential and service threads and the authenticated project database. It reports log problems separately.
- `doctor` also verifies registered processes, loopback TCP listeners, TLS, the login response and the admin redirect.
  It reports versions and the elapsed time from the startup record to each thread's first readiness signal. A restarted required thread fails the check.
- `selftest` exercises setup, process and file ownership, database fixtures, login, permissions and document files.
  D250 adds checks in its own `macos-checks.txt`. Each line contains a thread name and a test name, or `browser` and a scenario name.
- `browser` uses a temporary browser context and project-owned fixtures. Set `BROWSER_CHECK_EXECUTABLE` for another local Chromium executable.
  To select one scenario, append its name, for example `browser logout/logout-clean`.

Press **Ctrl+C** in the first terminal. Wait for the launcher to report its exit. A deliberate interrupt returns 130 and TERM returns 143.
After the launcher exits, run the lifecycle check on the stopped project.

```bash
/bin/bash @boilerplate/platform/macos.sh cycle
```

This checks readiness, refuses a duplicate, interrupts a startup after MongoDB starts and proves a clean restart and shutdown.
It leaves the checkout stopped. Use `start` again to continue development.

## Diagnose a refusal

| Observation | Action |
| --- | --- |
| Missing compiler, tool, download or checksum failure | Check the listed prerequisite and network. Keep the pinned digest. Rerun the installer. |
| Dependencies in use | Stop each foreground project that shares this framework. Wait for exit and retry. |
| Stale or unproven MongoDB owner | Preserve the socket, owner record and data. Inspect the launcher log and the specific process. Never delete an ambiguous socket. |
| Existing TLS identity rejected | Preserve the pair. Use a fresh project or arrange explicit renewal. |
| Port in use | Stop your other test instance or choose a free port. DEMO also reserves the Minew port, configurable with `PORT_MINEW`. |
| Readiness or a test failed | Inspect `runtime/log/current/project.log` and the affected thread's `boot.log`, `boot-phases.log` and `tests.log`. Check the first error. |
| Empty D250 product catalog | Check `assets/composed-references` and `inventory/inventory-collections`. Only the two documented empty product references are expected. |

## Platform boundary and regression

Node selects the adapter from `process.platform`. Shell tools use `uname -s`.
The Darwin helpers provide process identity, groups, descriptor locks, sessions, Unix socket peer identity and descriptor-bound file operations.
The Linux adapter keeps the codepad account, procfs and system utilities. The deployment scripts and systemd services stay on Linux.

Run these in the framework checkout for an offline review. Substitute the actual application path.

```bash
node @boilerplate/tooling/audit-platform.mjs --app ../d250 --files
node @boilerplate/tooling/test-platform.mjs
node @boilerplate/tooling/test-platform-files.mjs
node @boilerplate/tooling/test-macos-setup.mjs --app ../d250
node @boilerplate/tooling/test-darwin-packages.mjs
bash @boilerplate/tooling/test-platform-shell.sh
bash @boilerplate/tooling/test-launcher-exit.sh
```

The audit and optional export test need Git checkouts. On the Mac use the prepared tool path for standalone commands.
Run `source @boilerplate/platform/paths.sh` and `bp_darwin_paths` in Bash first.
Add `--fetch` to the package check to download and validate the supplemental locks for both architectures.
Compilation, loading and runtime verification require the target architecture. Run Linux release verification separately on an isolated devstage instance.
See the [verification record](verification.md) and [D250 startup measurements](verification.md#matched-d250-startup-on-the-two-hosts) for the tested configurations and timings.
