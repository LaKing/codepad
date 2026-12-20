# config - Configuration Loader

Loads declarative config definitions from module `config/` directories: each definition names a file in `ß.CFG`, which is read at boot (or created as a skeleton from defaults), and exposed synchronously as `ß.config.<module>.<name>` and `this.config.<name>` inside the owning module. Modules never touch `readFileSync`/`JSON.parse` for config. Because modules in the loader's own collection are scanned before it registers, `module.mjs` also runs a one-time post-pass over the already-loaded modules (issue #026) so same-collection `config/` directories — notably `rpc/config/limits.mjs` → `ß.config.rpc.limits` — load like any other.

## Contracts

`<name>` is the file name up to its first dot or `@`; a dotted base name (`api.extra.mjs`) is skipped with a notice and two definitions of one name are reported in red, as in `run/`. Each `config/<name>.mjs` exports a default function returning `{ file, defaults, required, secret, migrateFields, failure, validate, absent, hint }`:

| Property | Type | Required | Description |
|----------|------|----------|-------------|
| `file` | String | Yes | Filename inside `ß.CFG`. Extension decides the format: `.json` → `JSON.parse`, anything else → trimmed text. |
| `defaults` | Any | No | Skeleton value written when the file is missing. Function values — recursively, inside nested objects/arrays — are called once to produce the actual value, e.g. `secret: () => randomBytes(32).toString("hex")` for auto-generated secrets. |
| `secret` | Boolean | No | `true` resolves the file under `ß.SECRETS` and migrates its old `ß.CFG` location before loading. |
| `required` | Boolean | No | If `true` and the file is missing and no `defaults` exist, apply the failure policy. |
| `failure` | `"skip"` or `"fatal"` | No | Defaults to `"skip"`: log a redacted diagnostic and leave the config unavailable. `"fatal"` logs then terminates the thread through `Đ` (exit 101). Applies to migration, reads, creation, missing required files and validation. Independent of `secret`. |
| `validate` | Synchronous function | No | Must return exactly `true` for an accepted value. Runs before publishing defaults and after reading the stored winner. A false result or thrown error applies the failure policy. Must not mutate its input. |
| `absent` | `"error"` or `"notice"` | No | Only for a missing `required` file with no `defaults`. `"error"` (default) applies the failure policy as above. `"notice"` logs one notice (`Config <file> not provisioned: <hint>`), creates nothing and leaves the config unavailable, for a credential a clean instance is expected to lack. Any other value, or `"notice"` with `failure: "fatal"`, refuses the definition. |
| `hint` | String | No | How to provision a missing required file. Appended to the `absent` notice and to the error of a missing required file (`Config read refused for <file>: <hint>`). Never error text from a parser or validator. |

Behavior matrix:

| Scenario | Result |
|----------|--------|
| File exists | Normalize permissions, read, parse, store value |
| File missing, has `defaults` | Write skeleton from resolved defaults, store them |
| File missing, `required`, no defaults | Failure policy (skip by default); with `absent: "notice"` one notice and nothing loaded |
| File missing, optional, no defaults | Write blank blueprint (`{}` or `""`), store that value |
| File exists, parse error | Failure policy with a redacted diagnostic |

Settings remain under `config/`; credentials marked `secret: true` live under `secrets/`. Both directories remain private. `ß.SECRETS` defaults to `<project>/secrets`, overridden by `SECRETS_DIR`. Module access through `this.config` and `ß.config` is unchanged.

The config directory is treated as a private runtime mount. `ß.CFG` resolves to `./config` by default, overridable via the `CFG` or `CONFIG_DIR` environment variables (defined in `@boilerplate-general/environmental-constants`), and is normalized to mode `0700` on POSIX. Files read or written by this loader are normalized to mode `0600`. This is intentional: config files regularly hold API keys, session secrets, service-account material, and signing credentials.

## Pitfalls

- An optional missing file is materialized as a blank blueprint and its value is `{}` (`.json`) or `""` (text) — never `null`. Truthiness checks (`if (token)`) work; `=== null` checks do not.
- Loader errors default to non-fatal: the refused entry stays `undefined`, and no default or legacy credential fallback is loaded. `failure: "fatal"` is explicit for essential identities. Session, FOX resource and mobile-download signing secrets declare it and validate a nonempty string key; valid-but-empty JSON must not trigger an ephemeral replacement.
- `required: true` has no effect when `defaults` is also given: the skeleton branch wins and no error can occur.
- A file-level `@suffix` (`name@worker.mjs`) matches the thread NAME or the run mode (`@dev`, `@prod`), never a role. Role targeting requires a directory variant (`config@servers/`).
- A base file and its `@thread` variant share the same config key (basename before the first `@` or `.`); on the matching thread both load, the collision is reported in red, and the later file in name order (the `@thread` variant) wins — do not pair them.
- `this.config` is set per loader directory and the last processed directory replaces it wholesale; if a module ever uses both `config/` and `config@<variant>/`, only `ß.config.<module>` holds the merged result.

## Moving credentials out of settings

A credentials definition may declare `migrateFields: { from: "provider.json", keys: ["apiKey"] }`. This migrates string fields into its own JSON file before any config in that module directory is loaded. Only plain JSON filenames and regular files are accepted. An empty legacy field never replaces a nonempty destination; conflicting nonempty values or invalid data refuse both involved configs without exposing values. There is no authentication fallback to inline keys.

The operation serializes threads using a kernel `flock` on `ß.CFG/.config-migration.flock`, atomically writes the destination first, then removes source fields. Missing credentials get an empty string blueprint. Interrupted writes can safely be retried. Lock acquisition times out after five seconds and applies the declaring config’s failure policy. The helper holds the lease while the caller’s pipe is open, including awaited work; caller death closes that pipe and releases the lease. The persistent lock file is not itself a held lease and must never be unlinked during migration. This uses Linux `/proc/self/fd` and the existing launcher dependency `flock`, without a new npm dependency. flock execs the holder `sh -c 'echo locked; exec cat >/dev/null'` with the lock fd inherited: `locked` on its stdout means acquired, and `cat` holds the lease until the caller's stdin pipe reaches EOF. The holder is deliberately not a second node process, whose ~0.2 s start every lease (every config load) would pay; `cat` exits 0 on EOF, so a normal release still reads as success. The lease itself (`privateDirectory`, `withConfigLock`) is `@boilerplate/core/config-lock.mjs`, because the standalone credential tools (`@boilerplate/tooling/mcp-token.mjs`, `@installation-modules/mongodb/credentials.mjs`) must take the same one; `include/migrate-fields.mjs` re-exports it through `ß.CONFIG_LOCK`, so a child process that runs these includes without a thread first sets `globalThis.ß = { CONFIG_LOCK: await import(<ß.CONFIG_LOCK.MODULE_URL handed over by its parent>) }`. The loader's `module.mjs` returns `migrateFields`, `migrateSecret` and `migrateFieldsURL` (the include's URL, for such a child) on its module context, which the tester's selftests read through `this.ingress(ß.module.config)`. It also exports `MODULE_URL`, its own URL: the child processes of tester's `config-failure-policy` and `config-secret-first-boot` and zai's `endpoint-loader` import the real loader from it.

A legacy `.config-migration.lock` directory is refused with an actionable diagnostic. It has no owner metadata, so its age cannot prove abandonment: stop old migrators and inspect it before removing it. No automatic deletion or time-based eviction of a possibly live owner is performed. Unrelated settings are preserved; config files remain 0600 and the directory 0700. This migration does not update existing model lists.

## Secret directory migration

Before loading any config for a module, secret definitions move the same-named legacy file from `ß.CFG` to `ß.SECRETS`. The complete destination is written first; an identical legacy copy is removed on retry. Different nonempty files are never overwritten; migration errors follow `failure`, independently of secret storage: optional credentials are unavailable, while essential signing identities abort startup. Existing conflicting bytes remain untouched, and refused configs never reach skeleton generation. Blank legacy credential blueprints may be discarded when a destination already exists. Symlinks and non-regular files are refused. Secret JSON parse errors do not log content.

**A secret and a settings file of the same name.** A module may declare a secret definition and a non-secret definition with the same `file`: the credential lives in `secrets/<file>`, the settings in `config/<file>` (devpanel-reporter's `devpanel-reporter.json` pair). That `config/` file belongs to the settings definition, so the secret definition does not adopt it: it is never moved, refused as a conflict or merged, whether both files exist with different content or the instance is fresh. Refusals are recorded per location (`secrets/<file>` or `config/<file>`), so a refused secret never takes a settings file of the same name down with it. Pinned by `config-secret-settings-pair.mjs`.

Inline-field migrations run after file adoption and write directly into the secrets directory. Thus both original combined provider files and the intermediate separate credentials files upgrade without credential loss. Existing key values, session signatures and signed resource URLs are preserved. The same config migration lock serializes both operations.

Fresh skeletons use exclusive publication and every thread reads the winning file back. Concurrent first boots cannot each retain a different generated signing key.

Standalone FOX build credentials are stored under `secrets/firebase`, `secrets/fox-app-store` and `secrets/fox-play-store`. These directories are consumed by build scripts, not loader definitions. When upgrading another build host, move those directories from `config/` while build jobs are stopped, refusing any destination conflict, and retain directory 0700/file 0600 permissions. The D250 project directories have already been moved.

Regression placement: `config-migrate-fields.mjs`, `config-secret-directory.mjs`, `config-secret-first-boot.mjs`, `config-secret-settings-pair.mjs`, `config-failure-policy.mjs`, `config-migration-lock.mjs` and `config-lock-parent-death.mjs` live in
`@system-modules/tester@dev/selftest@worker/`: a loader module holds no `selftest/` (`@boilerplate-loaders/documentation.md`, Loader Execution Order).

Policy regressions run the real config loader in child processes and assert actual exit 101 for fatal failures, optional provider unavailability, unaffected settings, unchanged files and redacted diagnostics. Lease regressions verify contention, asynchronous mutual exclusion, release after SIGKILL, exception cleanup and refusal of unowned legacy locks; `config-lock-parent-death.mjs` pins that the lock file is free (non-blocking probe) within 1 s of the owner's SIGKILL and that a lease stays far below a node start.

Secret migration can adopt a nonblank legacy value over a blank published destination (`{}` or all-empty-string fields), under the shared process-death-safe lease. A populated, differing destination remains a conflict. The destination is atomically published before the legacy source is removed, allowing interrupted migration to retry.
