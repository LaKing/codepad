# basicauth - HTTP Basic Auth / IP / session auth layer with two credential sources and a login log

> **Execution environment:** Configuration changes, thread restarts and live
> authentication checks below apply to the selected devstage/production host.
> Do not start the framework or application in the authoring container. Run
> commands through SSH/deployment tooling, not a local mounted runtime path.

The authentication gate for the codepad server. A Fastify `onRequest` hook guards every HTTP request and a socket hook guards every Socket.IO connection, both backed by a composable `ß.hooks.authenticate` chain. Credentials come from two sources — a JSON config file and a per-user directory under the users root — and every attempt is recorded.

## Credential sources

**1. JSON config: `config/users.json`** (declared by `config/users.mjs`, loaded through the config loader into `this.config.users` / `ß.config.basicauth.users`). The file lives in `ß.CFG` (`./config` by default); the loader keeps the directory `0700` and the file `0600` and creates the skeleton `{ "users": {} }` on first boot. It is read at boot by every `servers` thread (`codepad` and `mcp` both load this module): a change takes effect after those threads restart (`bash verify.sh`, or `bash verify.sh codepad` followed by `bash verify.sh mcp`). Schema:

```json
{
  "users": {
    "alice": { "sha512": "<128 lowercase hex chars>" },
    "bob":   { "password": "plaintext — discouraged, kept for continuity with the retired users.json" }
  }
}
```

Exactly one of `sha512` or `password` per entry; `validate` refuses anything else, and a refused file leaves the config source unavailable with a red loader line (so `verify.sh` fails). Produce a digest with `printf '%s' "$password" | sha512sum | cut -d' ' -f1`. The file is never committed (`/config/` is excluded by the commit filter) and never overwritten by `deploy.sh`.

**2. Userdir: `<users root>/<username>/`** with `.hash` and, transiently, `.password`.

- `.hash` holds the SHA-512 of the UTF-8 password, lowercase hex, unsalted, one pass — the format already stored on this host and verified by the workflows dashboard and ALBERT. A `.hash` that is not 128 hex characters (a bcrypt string, for example) never authenticates (`credential-unusable`); bcrypt is not consulted.
- `.password` is a provisioning file and the operator's newest intent: on the next attempt for that user the server derives the digest, writes `.hash` (`0600`, exclusive temp file + rename), removes `.password`, then verifies. Both present and disagreeing → `.password` wins. Create it with `( umask 077; printf '%s' "$pw" > "<users root>/<user>/.password" )`; a trailing newline is tolerated, an empty file is not (`credential-unusable`, left in place, nothing written). If `.hash` cannot be written the attempt is still verified against the derived digest and one yellow line names the directory. An empty submitted password is refused (`bad-credentials`) before any source is consulted.
- Usernames on this source are one path component: `^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`. Anything else is `invalid-username` before the filesystem is touched.
- **Containment** (audit 2026-09-14, auditor-1-003): the users root is canonicalised with `realpath` (a root-level symlink is the documented migration shape); the user directory must be a real directory — a symlink or a file is `userdir-refused`; `.hash` and `.password` are opened with `O_NOFOLLOW`, so a symlinked credential file is refused by the kernel (`credential-unusable`) and never read, written over or unlinked. `.password` is unlinked only after it was read without following links and the `.hash` rename succeeded. The remaining lstat-to-write window needs write access to the users root, which already equals owning every credential in it.
- `.ip` (`authenticate.usersdir-ipauth.mjs`) lives in the same per-user directory and keeps its existing read-only lexical guard.

**Precedence.** A username defined in `config/users.json` is authoritative: the userdir is not consulted for it, so removing or changing a config entry can never leave a stale second credential alive. Any other name is decided by the userdir. `devel` (`******` when `ß.DEV` and `ALLOW_DEVEL_LOGIN=1`) and `ip` are independent mechanisms.

## Users root

`ß.USERS_DIR` defaults to `<project root>/users` (`ß.USERS_DIR.mjs`: `path.join(ß.CWD, "users")`). The only override is `USERS_DIR=<absolute path>` in the instance `.env`, passed through `codepad.mjs` when set. Nothing else hard-codes a location. Per-user directories and the root are owned by the service uid (`codepad`); recorded as acceptable because that uid already has full code rights on this host. Server-written `.hash` files are `0600`; the module never chmods operator-owned files.

The root is per-host state and is excluded from every copy path as a directory **and** as a root-level symlink: the root `.gitignore` line `/users` and `deploy.sh` pass-1 `--exclude='/users'`, both deliberately without a trailing slash (a `/users/` pattern matches a directory only — Git would commit a symlink, and a plain `rsync --delete` would replace a target's real users directory with it). `selftest@servers/users-root-exclusion.mjs` pins both shapes with real git and rsync probes.

**Migration from the former default `/srv/users`** (this change moves both the `.hash` and the `.ip` lookup; do one of these before the first restart, or IP auto-login stops until the directory exists):

- **A (recommended):** `USERS_DIR=/srv/users` in `.env` — one credential directory stays shared with the workflows dashboard and ALBERT, nothing moves.
- **B:** `ln -s /srv/users <project root>/users` — the default path is in effect, the directory stays single. Check first that `git check-ignore -q users` reports ignored and that `git status --short` does not list `users` afterwards.
- **C:** copy `/srv/users/<user>` into `<project root>/users/` — the instance owns its users, but the cross-tool consumers still read `/srv/users`, so the copies drift unless they are repointed (that lives in `/srv/workflows-project`).

At boot step 2000 `run@servers/announceCredentialSources.mjs` logs the resolved root, whether it exists, the number of config entries, and — when the root is missing while `/srv/users` exists — remedies A and B. A leftover `<project root>/users.json` (the retired plaintext source) is announced too; it is no longer read.

## Login log

Every attempt produces one record through `run@servers/logLogin.mjs`, written by the surface that knows the outcome, into two sinks:

1. A framework line in `project.log` — `msg` (green) on success, `ntc` (yellow) on failure:
   `login success user=alice source=userdir ip=203.0.113.9 surface=http at=2026-09-14T17:00:00.000Z`
   `login failure user=alice reason=bad-password ip=203.0.113.9 surface=http at=…`
2. A JSON line in `<project root>/userlog/logins/<YYYY-MM>.log` (`0600`; `userlog/` is git-ignored and deploy-excluded) with `at, outcome, username, source|reason, ip, surface, thread`.

`at` is an ISO timestamp in both sinks because the captured `project.log` carries none. What is an attempt: every HTTP request carrying an `Authorization` header (`success`, `bad-password`, `bad-credentials`, `unknown-user`, `no-credential`, `users-root-missing`, `malformed-header`, `invalid-username`, `credential-unusable`, `userdir-refused`, `identity-mismatch`), an IP auto-login (HTTP or socket, source `ip`), a devel login, and a socket connection that fails both session recovery and IP authentication (`username: null`, reason `no-session` or `session-invalid`, or `error` when the hook threw). Not an attempt: the bare 401 challenge and a connection or request carrying a valid session (continuation). Plaintext credentials never reach a log: `logLogin` takes an allow-listed record, no caller passes the password, and the username is sanitised (control characters and whitespace replaced, 64 characters max) because on a failed attempt it is attacker-controlled. File writes are fail-soft: one yellow line per directory per process, never a red line, never a throw into the request.

## Contracts

- **The authenticate chain.** Three hook files register on `ß.hooks.authenticate` with pinned indexes: `devel` (10), `credentials` (20, calls `run/verifyCredentials`), `usersdir-ipauth` (30). Handlers run in that order and their plain-object results are `Object.assign`-merged; `{}` means "no opinion". A handler returns `{ username, source }` only for the claimed username; the `credentials` handler additionally returns an advisory `{ reason }` on failure for the login log — never a username it did not verify. The chain is called twice by the HTTP route: once with only `{req,reply}` (IP path), once with submitted `{username,password}`.
- **Identity binding.** `route.basicauth` accepts a credentialed result only when `o.username === username` (the claimed name) — an auth hook can never substitute a different identity for a password submission; a mismatch is refused and logged as `identity-mismatch`. `run/verifyCredentials` resolves the username to a real direct-child directory of the canonical users root (see Containment above).
- **Basic parsing.** `fun/credentials.parseBasicAuthorization` splits on the FIRST colon: a password may contain colons (RFC 7617); a header without `Basic`, without decodable base64 or without a colon is `400` and logged as `malformed-header`.
- **Trusted client IP only.** `ipAuth` reads `req.ip` (Fastify's `trustProxy`), never the raw `X-Forwarded-For` header, so a directly-connected caller cannot forge the client IP to match someone's `.ip` file. `trustProxy` must name the **host running haproxy** — this container's default gateway — and nothing wider: the thread binds `0.0.0.0` inside its netns, so trusting the bridge's range (`10.0.0.0/8`) would let any sibling container forge `X-Forwarded-For` and log in as an IP-authorized user. It then normalizes the *spelling* of that already-selected hop through `@fastify-modules/fastify`'s canonical `clientIp` (`trustProxy: false` → `stripMapped` only, no hop re-selection), because `req.ip` returns the IPv4-mapped form verbatim and `::ffff:1.2.3.4` never string-equals the `1.2.3.4` in a `.ip` file. The socket surface feeds in an address `socketio.init` already resolved with the same helper, so both surfaces agree by construction.
- **`ipAuth` honours a claimed username.** On the credentialed call it checks only the submitted username's `.ip` (resolved as a *direct child* of the users root); with no username it scans every user. So it can confirm an identity but never substitute one.
- **Socket auth.** `socket.authenticate.mjs` gates connections by decrypting the session cookie (username present) or falling back to the same IP auth; it returns a `{ basicauth: true }` flag and does not itself write the session. It records IP admissions and refused connections (see Login log).
- **Pure helpers** live in `fun/credentials.mjs` (`sha512Hex` default; `isSha512Hex`, `digestsEqual` — constant-time —, `parseBasicAuthorization`, `validUsername`, `safeLogName`) and are reached as `this.fun.credentials` / `this.fun.credentials.<name>`.

## Pitfalls

- **Loopback requests bypass ALL auth.** `route.basicauth` returns early (no authentication, no record) when the connection's **peer** (`req.socket.remoteAddress`) is `127.0.0.1`, `::1`, or `::ffff:127.0.0.1`. This is intentional — local MCP access uses its own `validateRequest`. It deliberately does **not** read `req.ip`: that is the RESOLVED CLIENT, so once `trustProxy` names the gateway, a forwarded request whose `X-Forwarded-For` ended in `127.0.0.1` would resolve to loopback and skip authentication. haproxy appends the real client to the right of any client-sent header, so that is unreachable through it — but a bypass must not depend on one proxy option staying correct. Do not "simplify" this back to `req.ip`.
- **`ipAuth` runs last in the merge, by index.** Until 2026-08-22 `ipAuth` ignored the submitted username, so from any IP-authorized address its IP-derived name overwrote the one the password hook had just verified, `route.basicauth`'s `o.username === username` guard saw the mismatch, and every *other* user got an inescapable 401 loop against correct credentials. Fixed by making `ipAuth` answer only for a claimed username; the equality guard in `route.basicauth` stays as defence in depth — **do not remove it**, and do not reintroduce a handler that returns an identity nobody claimed. The indexes (10/20/30) make the merged `source` deterministic; a new handler must pick a free index rather than none.
- **`devel` backend.** When `ß.DEV` is true and the environment has `ALLOW_DEVEL_LOGIN=1`, any username authenticates with password `******`. Set the variable in `.env` only on an isolated development instance. Production ignores it. `selftest@servers/devel-login.mjs` pins both conditions.
- **Config changes need a restart; userdir changes do not.** `config/users.json` is read once at boot by the loader (the framework's model for config) on each `servers` thread; the userdir is read on every attempt.
- **Per-attempt logging is per-event by design.** A credential-stuffing flood or unauthenticated socket probes produce one yellow line each, next to `socketio.init`'s existing "Unauthenticated Socket dropped" line. Accepted for the audit value; the file sink rolls monthly.
- **The dev checkout is a codepad project.** A `users/` directory under `/srv/codepad4` is browsable through the `/srv/codepad4-project` view by any logged-in user — who already has full write rights on every project under this host's threat model. The live instance under `/var/codepad` is not a project.

## Selftests (`selftest@servers/`, both servers threads)

`credentials-config` (config entries, precedence, the definition and its validator, the `credentials` hook contract), `credentials-userdir` (`.hash`, `.password` materialisation, empty-password refusal, lexical rejection, symlink escapes, root-level symlink), `login-logging` (both sinks, no password, sanitisation, fail-soft), `route-basicauth` (the onRequest handler end to end with a fake fastify), `socket-authenticate` (session continuation, IP admission, refusals), `users-root` (default, override, no retired literal, boot announcement), `users-root-exclusion` (git and rsync probes for both shapes). All use randomized `mkdtemp` fixtures under `ß.RUNTIME.temporary`, no network and no shared state.
