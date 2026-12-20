# nodejs - Node.js host installation scripts (nvm-based runtime install, optional dnf module stream)

> **Execution environment:** The source container is for authoring and offline
> checks only. Framework/application startup, restarts, live CLI, selftests,
> database operations and browser verification belong on the selected devstage
> or production host, never in the source container or through a local mount.
> See `@boilerplate/documentation/deployment-environments.md` for host mapping
> and remote execution. Historical local-run examples do not override this rule.

Installs Node.js on the host system: the auto-invoked path installs nvm plus the project's PINNED Node major (`@boilerplate/node-version`, currently 22) for the framework runtime user, and an optional script installs a system-wide dnf-managed Node.js from the Fedora `nodejs:20` module stream. Both scripts are idempotent and skip work that is already done so re-runs complete quickly. The pin is the single place a major changes; moving to 24 is its own validated release.

## Entry Points

- `dnf.sh` - **Auto-invoked by `@boilerplate/install.sh`** via its per-module `*/*/dnf.sh` loop. Thin wrapper that delegates to `nvm-install.sh` (passes `${user:-codepad}`).
- `nvm-install.sh` - Installs nvm and the pinned Node major's current release for a given user (default `codepad`). Can also be called standalone. It never changes the account-wide nvm default: other applications share the account, and every consumer (installer, service unit, `dependencies.sh`, starter) resolves the pinned executable explicitly with `nvm which <major>`.
- `dnf-install.sh` - Optional, not auto-invoked. Installs Node.js from the Fedora dnf `nodejs:20` module stream.

## nvm-install.sh

Usage: `bash nvm-install.sh [user]` (default user: `codepad`)

Behavior:
- Ensures `tar` and `libatomic` are installed (`rpm -q` guard for each).
- Installs `nvm` for the target user only when missing or older than the pinned version (`v0.40.3`).
- Installs the pinned major only when its locally installed release differs from `nvm version-remote <major>`; otherwise skipped. Calls `nvm install <major>` in a child shell; `--no-use` is only an nvm sourcing option. Existing default aliases are preserved, and a default created for this major on first installation is removed when no default existed before.
- Prints the pinned major's executable path and version.

## dnf-install.sh

Usage: `bash dnf-install.sh`

Behavior:
- Copies the bundled Fedora modular repo definitions (`fedora-modular.repo`, `fedora-updates-modular.repo`) into `/etc/yum.repos.d/`, but only when the target file is missing or differs (`cmp -s` guard). These metalink-based repo definitions enable the `nodejs:20` module stream on systems where the modular repos are not configured by default.
- If `node` is not installed, runs `dnf module enable nodejs:20` followed by `dnf install nodejs`.
- If `node` is already installed, runs `dnf check-update nodejs` and only updates when an update is available (exit code 100). When already at the latest available version (exit code 0), the install/update step is skipped entirely.
- Installs `libatomic` only when missing (`rpm -q libatomic` guard).

## Pitfalls

- The framework runtime is the **pinned-major nvm-installed** Node.js, resolved as `NODE_BIN` by `@boilerplate/install.sh` via `nvm which <major>` for the runtime user and written into the service unit. `starter.sh` refuses a different running major (`NODE_ALLOW_MAJOR_MISMATCH=yes` accepts it for one start). Running `dnf-install.sh` does not change what the framework runs.
- The Fedora `nodejs:20` dnf stream lags behind upstream — only call `dnf-install.sh` when a system-wide, dnf-managed node is required.
- These are system-level installation utilities, not Boilerplate modules: there is no `module.mjs`, nothing here loads at runtime.

Package-manager, repository-copy and Node verification failures return nonzero; the optional system install cannot report success after a missing Node installation.

The nvm bootstrap is vendored with its MIT license and checked against a committed SHA-256 before execution. Script-mode component downloads use the immutable commit recorded in vendor/README.md — the tag's peeled COMMIT, never the annotated tag object's SHA (raw.githubusercontent.com returns 404 for it; that only surfaces on a host without nvm). Upstream's bootstrap exits 0 when those downloads fail, so nvm-install.sh verifies `~/.nvm/nvm.sh` loads afterwards. PROFILE=/dev/null prevents profile auto-editing; the framework sources nvm explicitly. There is no curl-to-shell bootstrap.

Installer regression check: `node @installation-modules/nodejs/test-nvm-install.mjs` exercises the child shell with stubbed nvm, without root or downloads (existing default, absent default, installation failure).
