#!/bin/bash
# CODEPAD icon: mdi-atom-variant
# CODEPAD hint: Retired publishing wrapper
# CODEPAD popup: false
printf '%s\n' 'publish.sh is retired. Use push.sh for Git commits or restart.sh for process control.' >&2
return 1 2>/dev/null || exit 1
