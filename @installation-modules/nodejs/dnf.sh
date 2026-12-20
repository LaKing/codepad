#!/bin/bash
# Auto-invoked by @boilerplate/install.sh via the per-module */*/dnf.sh loop.
# Delegates to nvm-install.sh — installs nvm + the latest upstream Node.js
# for the framework runtime user (defaults to codepad).
#
# For the optional dnf-based install (Fedora nodejs:20 module stream), call
# dnf-install.sh in this directory directly.

bash "$(dirname "$0")/nvm-install.sh" "${user:-codepad}"
