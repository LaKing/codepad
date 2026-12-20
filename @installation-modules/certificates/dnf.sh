#!/bin/bash

## Installation supplies the executable; runtime owns certificate provisioning.
set -euo pipefail
if ! command -v openssl >/dev/null 2>&1
then
    dnf -y install openssl
fi
