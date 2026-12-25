# Sourced only on Darwin. The system Bash can bootstrap the same tools as the launcher.
source "$(dirname "${BASH_SOURCE[0]}")/paths.sh" || exit 1
bp_darwin_paths || exit 1
if (( BASH_VERSINFO[0] * 100 + BASH_VERSINFO[1] < 501 ))
then
    newer=$(command -v bash)
    [[ -x $newer && ! $newer -ef $BASH ]] || { echo "Bash 5.1+ required" >&2; exit 1; }
    exec "$newer" "$0" "$@"
fi
PATH="$(dirname "$BASH"):$PATH"
export PATH
