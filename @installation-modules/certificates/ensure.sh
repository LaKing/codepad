#!/bin/bash

## Runtime-only: OpenSSL must already be installed. Never replace an existing identity.
set -euo pipefail
umask 077

CERT_DIRECTORY=${1:?certificate directory required}
mkdir -p "$CERT_DIRECTORY"
CERT_DIRECTORY=$(realpath -e "$CERT_DIRECTORY")
exec 9> "$CERT_DIRECTORY/.provision.lock"
flock -w 20 9 || { echo "Certificate provisioning lock timed out: $CERT_DIRECTORY" >&2; exit 1; }

KEY_FILE="$CERT_DIRECTORY/localhost.key"
CRT_FILE="$CERT_DIRECTORY/localhost.crt"
STAGING=""

cleanup()
{
    if [[ -n "$STAGING" ]]
    then
        rm -rf -- "$STAGING"
    fi
}

validate_pair()
{
    local cert_public key_public
    cert_public=$(openssl x509 -in "$1" -noout -pubkey) || return 1
    key_public=$(openssl pkey -in "$2" -passin pass: -pubout) || return 1
    [[ -n "$cert_public" && "$cert_public" = "$key_public" ]] || return 1
    if ! openssl x509 -in "$1" -noout -checkend 0 >/dev/null
    then
        echo "Certificates: identity expired; renew it explicitly, existing files preserved" >&2
        return 1
    fi
    if ! openssl x509 -in "$1" -noout -checkend 604800 >/dev/null
    then
        echo "Certificates: identity expires within seven days; explicit renewal required"
    fi
}

trap cleanup EXIT
command -v openssl >/dev/null || { echo "Certificates require installed OpenSSL" >&2; exit 1; }

if [[ -e "$KEY_FILE" || -L "$KEY_FILE" || -e "$CRT_FILE" || -L "$CRT_FILE" ]]
then
    if [[ ! -f "$KEY_FILE" || ! -f "$CRT_FILE" ]] || ! validate_pair "$CRT_FILE" "$KEY_FILE"
    then
        echo "Certificates: incomplete, unreadable, malformed or mismatched pair in $CERT_DIRECTORY; existing files preserved" >&2
        exit 1
    fi
    exit 0
fi

STAGING=$(mktemp -d "$CERT_DIRECTORY/.generate-XXXXXXXX")
san="DNS:localhost,IP:127.0.0.1,IP:::1"
if [[ $(uname -s) == Darwin ]]; then
    san+=",DNS:bp.localhost,DNS:*.bp.localhost"
fi
if ! openssl req -x509 -nodes -newkey rsa:2048 \
    -keyout "$STAGING/localhost.key" -out "$STAGING/localhost.crt" \
    -days 3650 -subj "/C=HU/ST=Local/L=Local/O=Boilerplate/OU=Dev/CN=localhost" \
    -addext "subjectAltName=$san" 2> "$STAGING/openssl.log"
then
    cat "$STAGING/openssl.log" >&2
    echo "Certificates: self-signed generation failed; no existing identity changed" >&2
    exit 1
fi
validate_pair "$STAGING/localhost.crt" "$STAGING/localhost.key"
chmod 600 "$STAGING/localhost.key"
chmod 644 "$STAGING/localhost.crt"
## No-clobber publication while every framework TLS consumer holds this lock.
## An interrupted publication leaves a partial pair which the next attempt refuses.
ln "$STAGING/localhost.key" "$KEY_FILE"
ln "$STAGING/localhost.crt" "$CRT_FILE"
echo "Certificates: generated self-signed identity in $CERT_DIRECTORY"
