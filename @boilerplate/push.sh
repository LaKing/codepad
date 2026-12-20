#!/bin/bash
## Renamed to checkpoint.sh. Kept so existing wrappers and habits keep working;
## it hands over to checkpoint.sh, which also publishes when an upstream exists.

## A deliberate administrator invocation drops privileges before loading project code.
if [[ $EUID -eq 0 ]]
then
    exec /usr/sbin/runuser -u codepad -- /bin/bash "${BASH_SOURCE[0]}" "$@"
fi

echo "push.sh is now checkpoint.sh — running @boilerplate/checkpoint.sh" >&2
exec /bin/bash @boilerplate/checkpoint.sh "$@"
