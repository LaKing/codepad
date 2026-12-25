# Shutdown fixtures can source the runtime from anywhere, without a launcher preamble.
source "$(dirname "${BASH_SOURCE[0]}")/paths.sh" || return 1
bp_darwin_paths || return 1
bp_host_track_master()
{
    local token rc
    declare -gA BP_DARWIN_MASTERS
    if token=$(bp_host_starttime "$1")
    then
        BP_DARWIN_MASTERS[$1]=$token
    else
        rc=$?
        BP_DARWIN_MASTERS[$1]=unknown
        [[ $rc == 1 ]] || return 1
        BP_DARWIN_MASTERS[$1]=exited
    fi
}
bp_host_master_token()
{
    local token=${BP_DARWIN_MASTERS[$1]:-}
    case "$token" in
        "") bp_host_starttime "$1" ;;
        exited) return 1 ;;
        unknown) return 2 ;;
        *) echo "$token" ;;
    esac
}
bp_host_unstamped() { return 1; }
bp_host_starttime()
{
    local rc
    "$BP_DARWIN_TOOLS/darwin-identity" "$1" && return 0
    rc=$?
    [[ $rc == 3 ]] && return 1
    return 2
}
bp_host_group()
{
    local current saved=${BP_DARWIN_MASTERS[$1]:-}
    if [[ -n $saved ]]
    then
        if current=$(bp_host_starttime "$1")
        then
            [[ $current == "$saved" ]] || return 2
        else
            [[ $? == 1 ]] || return 2
        fi
    fi
    "$BP_DARWIN_TOOLS/darwin-identity" "$1" group
}
bp_host_alive()
{
    local token rc
    token=$("$BP_DARWIN_TOOLS/darwin-identity" "$1" running) || {
        rc=$?
        [[ $rc == 3 ]] && return 1
        return 2
    }
    [[ -z ${2:-} || $token == "$2" ]]
}
bp_host_socket_owner() { [[ -O "$1" && ! -L "$1" ]]; }
bp_host_prepare()
{
    local framework token tool dir
    framework=$(cd -P "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P) || return 1
    [[ -O . && -O "$framework" && -f @boilerplate/version && $EUID != 0 ]] || {
        echo "Native development needs a user-owned project and framework" >&2
        return 1
    }
    for tool in bin/flock bin/setsid darwin-identity darwin-socket; do
        [[ -x "$BP_DARWIN_TOOLS/$tool" ]] || { echo "Run bash @boilerplate/platform/build-darwin.sh first" >&2; return 1; }
    done
    token=$(bp_host_starttime "$$") && [[ $token =~ ^[1-9][0-9]+$ ]] || return 1
    realpath -e -- . >/dev/null && stat -c %i -- . >/dev/null || { echo "GNU coreutils required" >&2; return 1; }
    NODE_BIN=${NODE_BIN:-$(command -v node)} || return 1
    export NODE_BIN
    for dir in runtime runtime/processes runtime/processes/sockets runtime/processes/cli runtime/processes/owned runtime/processes/mongodb runtime/mongodb runtime/cert config secrets datastore; do
        [[ ! -L $dir && ( ! -e $dir || ( -d $dir && -O $dir ) ) ]] || { echo "Unsafe directory: $dir" >&2; return 1; }
    done
}
