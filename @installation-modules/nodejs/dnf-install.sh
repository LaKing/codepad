#!/bin/bash
# Install or update Node.js from the Fedora dnf nodejs:20 module stream.
# This stream lags behind upstream — for the latest release use nvm-install.sh.
# Not auto-invoked by @boilerplate/install.sh; call this script explicitly
# when a system-wide, dnf-managed node is required.

# Anchor on script directory so .repo files resolve regardless of caller cwd.
cd "$(dirname "$0")" || exit 1

# Ensure repo files are in place / up to date
for i in *.repo
do
    target="/etc/yum.repos.d/$i"
    if [ ! -f "$target" ] || ! cmp -s "$i" "$target"; then
        echo "Updating repo: $i"
        cp -f "$i" "$target" || exit 1
    fi
done

# Decide whether (re)install is needed
need_install=0
if ! command -v node >/dev/null 2>&1
then
    echo "NodeJs not installed"
    need_install=1
else
    installed=$(node --version) || exit 1
    # dnf check-update: 0 = up-to-date, 100 = updates available, other = error
    dnf -q check-update nodejs >/dev/null 2>&1
    rc=$?
    if [ "$rc" = "100" ]; then
        echo "NodeJs $installed has an update available"
        need_install=1
    elif [ "$rc" = "0" ]; then
        echo "NodeJs $installed already at latest available version"
    else
        echo "dnf check-update nodejs failed (rc=$rc)" >&2
        exit 1
    fi
fi

if [ "$need_install" = "1" ]
then
    echo "Install/Update NodeJs"
    dnf -y module enable nodejs:20 || exit 1
    dnf -y install nodejs || exit 1
    node --version || exit 1
fi

# libatomic — only install if missing
rpm -q libatomic >/dev/null 2>&1 || dnf -y install libatomic
