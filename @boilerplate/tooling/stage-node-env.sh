#!/bin/bash
## Sourced by the stage-*.sh scripts: exports NODE_BIN and PATH for the Node major the instance pins
## (@boilerplate/node-version), the system Node when it matches, else codepad's nvm — the same rule the devpanel
## drive commands apply. Argument: the instance root.
instance=${1:?instance root}
pin=$(cat "$instance/@boilerplate/node-version")
if [ "$(/usr/bin/node -p 'process.versions.node.split(".")[0]' 2>/dev/null)" = "$pin" ]; then
    node_bin=/usr/bin/node
else
    set +u; export NVM_DIR=${NVM_DIR:-/var/codepad/.nvm}; . "$NVM_DIR/nvm.sh"; node_bin=$(nvm which "$pin"); set -u
fi
export NODE_BIN="$node_bin" PATH="$(dirname "$node_bin"):/usr/bin:/bin"
