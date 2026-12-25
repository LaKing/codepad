# Linux installation

Run the installer as root on the selected Linux deployment host with dnf and systemd.
Use the [deployment environments guide](../../documentation/deployment-environments.md) to identify the right host.
Keep the authoring checkout for editing and offline checks. Use the [Darwin guide](../darwin/README.md) for native Mac development.

## Choose the entry point

| Layout | Command from the project root |
| --- | --- |
| Physical framework checkout | `./platform/linux/install.sh` |
| Application with a linked or copied framework | `bash @boilerplate/platform/linux/install.sh` |
| Project with a dedicated setup wrapper | Keep using the wrapper for its instance settings and follow-up steps |

The platform installer sources `@boilerplate/install.sh`. Existing deployments can still call that file directly.
It works from any directory, including `bash install.sh` inside `@boilerplate/`.
The application command keeps the logical path to `@boilerplate`, so a link selects the application containing the link.
The framework shortcut resolves to the same installer in its physical checkout.

## Instance and service settings

The instance root is the directory above `@boilerplate`. The current shell directory does not select the instance.
The project name defaults to the root's name. Wrappers can set `workingDirectory`, `project`, `user`, `service` and `node_env` before sourcing the installer.
The shared `@boilerplate/project-root.sh` check requires `@boilerplate/version` before the privilege check, package installation or ownership changes.
Case 23 in `tooling/operator-script-check.sh` covers the directory guard.

The installer prepares the service account, pinned Node major, module packages, dependencies and systemd unit.
A wrapper that controls startup can set `INSTALL_NO_START=1`. A pending project database migration also prevents startup.
Check for `INSTALL COMPLETE`, then follow the deployment's normal startup and readiness checks.
