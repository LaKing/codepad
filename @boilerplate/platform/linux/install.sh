#!/bin/bash
# Keep the deployed installer and its sourceable contract intact. A linked application's logical
# @boilerplate path selects its own instance. Only the framework-root shortcut needs resolution.
[[ $(uname -s) == Linux ]] || { echo "The Linux installer requires Linux" >&2; exit 1; }
bp_linux_install_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -L) || exit 1
if [[ $bp_linux_install_dir != */@boilerplate/platform/linux ]]; then
    bp_linux_install_dir=$(cd -P "$bp_linux_install_dir" && pwd -P) || exit 1
fi
source "${bp_linux_install_dir%/platform/linux}/install.sh"
