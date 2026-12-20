#!/bin/bash
# Append one public key from stdin only if its fingerprint is not authorized.
# Run as the account owning authorized_keys. Preserve options/comments and never
# replace existing entries. The key is public, but avoid echoing it into logs.
set -euo pipefail
umask 077
authorized=${1:?authorized_keys path required}
[[ ! -L "$authorized" ]]
mkdir -p -- "$(dirname -- "$authorized")"
lock="${authorized}.lock"
[[ ! -L "$lock" ]]
exec 9>"$lock"
flock 9
keyfile=$(mktemp "$(dirname -- "$authorized")/.authorize-key.XXXXXX")
trap 'rm -f -- "$keyfile"' EXIT
cat > "$keyfile"
fingerprints=$(ssh-keygen -lf "$keyfile")
[[ $(printf '%s\n' "$fingerprints" | wc -l) -eq 1 ]]
fingerprint=$(printf '%s\n' "$fingerprints" | awk '{print $2}')
if [[ -f "$authorized" ]]
then
    existing=$(ssh-keygen -lf "$authorized" 2>/dev/null || true)
    if printf '%s\n' "$existing" | awk '{print $2}' | grep -qxF -- "$fingerprint"
    then
        chmod 600 "$authorized"
        echo 'SSH key already authorized'
        exit 0
    fi
fi
# Separate an existing last line even when it has no trailing newline.
[[ ! -s "$authorized" ]] || printf '\n' >> "$authorized"
cat "$keyfile" >> "$authorized"
printf '\n' >> "$authorized"
chmod 600 "$authorized"
echo 'SSH key appended; existing authorizations preserved'
