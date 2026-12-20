# certificates - Runtime TLS identity

TLS consumers impose this module and await
`this.ingress(ß.module.certificates).run.ensure.checked()` before creating
a server. The named procedure propagates failures; the ordinary run wrapper
logs failures for interactive callers. Plain HTTP does not invoke it.

## Contracts

- Files are `runtime/cert/localhost.key` and `localhost.crt`. Both valid and
  matching: preserve their bytes. Neither present: generate a self-signed
  RSA-2048 identity, CN localhost, valid 3650 days, with localhost/loopback SANs.
  Partial, malformed, unreadable or mismatched material: fail and preserve it.
- `ensure.sh` holds a filesystem lock across validation and publication. Keys
  and generation scratch are private from creation (0600 key, 0700 staging);
  certificates are 0644. Generation occurs in private staging and publishes
  without overwriting either destination. Interrupted partial publication is
  refused on the next attempt. All framework TLS consumers use this check.
- Installation only supplies OpenSSL. Runtime performs no package install,
  network call, ownership escalation or automatic renewal.
- Migration links `runtime/cert` to the existing resolved certificate store.
  The original store stays in place, preserving external sharing relationships.
  A conflicting destination is refused. Fresh projects create their store in
  runtime/cert. Cleanup and image refresh preserve it.

## Pitfalls

Module initialisers run concurrently. The certificate operation belongs to
`run/`, loaded before any module initialiser, rather than a method returned
by module initialisation or a later bootstep. Call the named `checked` overlay
when failure must propagate before server construction.

Offline regression fixtures: `node @boilerplate/tooling/test-runtime.mjs`.

Pair validation includes expiry: expired pairs are refused without replacing any
files, and pairs expiring within seven days emit a warning. Renewal remains an
explicit identity-management operation; no automatic certificate replacement occurs.
