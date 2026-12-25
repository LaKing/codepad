# Keep the existing Linux service account and toolchain.
bp_host_prepare()
{
    if [[ $(whoami) != codepad ]]; then
        echo "Only user codepad should run this file" >&2
        return 1
    fi
}
bp_host_socket_owner() { chown -R codepad:codepad "$1" || true; }
bp_host_starttime()
{
    local stat
    stat=$(cat "/proc/$1/stat" 2>/dev/null) || return 1
    echo "${stat##*) }" | awk '{print $20}'
}
bp_host_track_master() { :; }
bp_host_master_token() { bp_starttime "$1"; }
bp_host_unstamped() { return 0; }
bp_host_group() { pgrep -g "$1" 2>/dev/null || true; }

bp_host_alive()
{
    kill -0 "$1" 2>/dev/null || return 1
    local state token
    state=$(ps -o stat= -p "$1" 2>/dev/null | tr -d ' ')
    [[ ${state:0:1} == "Z" ]] && return 1
    if [[ -n "${2:-}" ]]
    then
        token=$(bp_starttime "$1") || return $?
        [[ "$token" == "$2" ]] || return 1
    fi
    return 0
}
