#!/bin/bash
# Install or update nvm + the latest upstream Node.js for a target user.
# Idempotent: skips nvm install when already at-or-above the pinned version,
# skips Node.js install when already at the latest upstream release.
#
# Usage: bash nvm-install.sh [user]   (default: codepad)

target_user="${1:-codepad}"
NVM_PINNED="0.40.3"
# The COMMIT the v0.40.3 tag points to — not the annotated tag object
# (d025499c…), which raw.githubusercontent.com cannot serve (404).
NVM_COMMIT="977563e97ddc66facf3a8e31c6cff01d236f09bd"
NVM_INSTALL_SHA256="2d8359a64a3cb07c02389ad88ceecd43f2fa469c06104f92f98df5b6f315275f"
NVM_BOOTSTRAP="$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/vendor/nvm-install.sh"

if ! id -u "$target_user" >/dev/null 2>&1; then
    echo "User $target_user does not exist"
    exit 1
fi

target_home=$(getent passwd "$target_user" | cut -d: -f6)

# nvm needs tar to extract Node tarballs; libatomic is required by the runtime.
# The rpm -q probes are tolerant; a failed install is not (no `set -e` here).
for package in tar libatomic
do
    if ! rpm -q "$package" >/dev/null 2>&1 && ! dnf -y install "$package"
    then
        echo "Error: dnf install $package failed" >&2
        exit 1
    fi
done

# Install / upgrade nvm itself.
need_nvm=1
if [ -s "$target_home/.nvm/nvm.sh" ]; then
    current=$(runuser -l "$target_user" -c '. "$HOME/.nvm/nvm.sh" && nvm --version' 2>/dev/null)
    if [ -n "$current" ] && [ "$(printf '%s\n%s\n' "$NVM_PINNED" "$current" | sort -V | head -n1)" = "$NVM_PINNED" ]; then
        need_nvm=0
        echo "nvm $current already at-or-above pinned $NVM_PINNED — skipping"
    fi
fi
if [ "$need_nvm" = "1" ]; then
    echo "Installing nvm v$NVM_PINNED for $target_user"
    if ! printf '%s  %s\n' "$NVM_INSTALL_SHA256" "$NVM_BOOTSTRAP" | sha256sum --check --status
    then
        echo "Error: vendored nvm bootstrap checksum mismatch" >&2
        exit 1
    fi
    if ! runuser -l "$target_user" -c "NVM_INSTALL_VERSION='$NVM_COMMIT' METHOD=script PROFILE=/dev/null bash '$NVM_BOOTSTRAP'"
    then
        echo "Error: nvm installation failed"
        exit 1
    fi
    # Upstream's bootstrap exits 0 even when its script-mode downloads fail.
    if ! runuser -l "$target_user" -c '[ -s "$HOME/.nvm/nvm.sh" ] && . "$HOME/.nvm/nvm.sh" && nvm --version' >/dev/null 2>&1
    then
        echo "Error: nvm installation failed ($target_home/.nvm/nvm.sh missing or unusable)" >&2
        exit 1
    fi
fi

# Install / upgrade Node.js only when the upstream latest differs from local.
## The project pins ONE Node major (@boilerplate/node-version). Install that
## major's current release for the runtime user and report its executable.
## The account-wide nvm default is left alone: other applications share it,
## and every consumer resolves the pinned executable explicitly (`nvm which`).
NODE_MAJOR=$(tr -d '[:space:]' < "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/../../@boilerplate/node-version")
if ! [[ "$NODE_MAJOR" =~ ^[0-9]+$ ]]
then
    echo "Error: @boilerplate/node-version must hold one Node major" >&2
    exit 1
fi
if ! runuser -l "$target_user" -c '
    export NVM_DIR="$HOME/.nvm"
    . "$NVM_DIR/nvm.sh"
    major="$1"
    installed=$(nvm version "$major" 2>/dev/null)
    latest=$(nvm version-remote "$major" 2>/dev/null)
    if [ -n "$installed" ] && [ "$installed" != "N/A" ] && [ "$installed" = "$latest" ]; then
        echo "Node.js $installed already current for major $major — skipping"
        exit 0
    fi
    echo "Installing Node.js major $major (installed=$installed latest=$latest)"
    # --no-use is a sourcing option for nvm.sh, not an install option.
    # Activation affects only this child shell. Preserve absence of a default
    # alias too: nvm creates one on the first successful installation.
    had_default=0
    if [ -e "$NVM_DIR/alias/default" ]; then had_default=1; fi
    nvm install "$major" > /dev/null
    install_status=$?
    if [ "$had_default" = 0 ] && [ -f "$NVM_DIR/alias/default" ] && [ "$(cat "$NVM_DIR/alias/default")" = "$major" ]; then
        rm -- "$NVM_DIR/alias/default"
    fi
    exit "$install_status"
' _ "$NODE_MAJOR"; then
    echo "Error: Node.js installation failed"
    exit 1
fi

runuser -l "$target_user" -c '. "$HOME/.nvm/nvm.sh" && echo "Node $1: $(nvm which "$1")" && "$(nvm which "$1")" --version' _ "$NODE_MAJOR"
