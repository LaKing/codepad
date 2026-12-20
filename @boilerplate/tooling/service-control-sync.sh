#!/bin/bash
## The installed service-control files of one instance, kept in step with the code that renders them
## (core/service-control.mjs through render-service-control.mjs). Sourced, never run:
##   install-service-control.sh  — bp_service_destination, the one map of rendered name → installed path;
##   deploy-release.sh, rollback-release.sh — bp_service_reprovision, as root with the service stopped,
##     so a release (or its rollback) also carries a changed unit, not only changed code;
##   quick-deploy.sh — bp_service_drift, as codepad: it cannot write units, so it refuses instead;
##   deploy-release.sh, quick-deploy.sh — bp_service_gate, sent over SSH (declare -f) by the deploying checkout,
##     because an older pinned candidate does not have it.
## The installer's arguments are the instance's own, read back from its installed unit (User=,
## NODE_ENV=). Re-provisioning takes the caller's Node: the release's resolution of the major-only pin
## (@boilerplate/node-version), the one it installs dependencies with, so a newer nvm patch release
## reaches the unit at the next full deploy. The drift check keeps the unit's NODE_BIN: a patch
## release is not a code change, and refusing every quick deploy over one would be noise.

# bp_service_destination <rendered name> <unit> <instance> <identity> — prints the installed path,
# nothing for the installer's own bookkeeping files; returns 1 for an unknown name.
bp_service_destination()
{
    case "$1" in
        unit) echo "/etc/systemd/system/$2" ;;
        tmpfiles) echo "/etc/tmpfiles.d/boilerplate-control-$3.conf" ;;
        metadata) echo "/etc/boilerplate/projects/$4.json" ;;
        identity | manifest | helper-version) ;;
        *.socket | *@.service) echo "/etc/systemd/system/$1" ;;
        *) return 1 ;;
    esac
}

# bp_service_env <unit> <name> — one Environment= value the unit was provisioned with.
bp_service_env()
{
    systemctl show "$1" -p Environment --value | tr ' ' '\n' | sed -n "s/^$2=//p"
}

# bp_service_gate <root> [<expected mode>] — any user, read-only: prints the mode (production or development) of the
# project.service that runs in <root>, or returns 1 with the reason. One query answers both, so the mode belongs to the
# instance being deployed. Decision: not bp_service_env, which also answers an unreadable, quoted or repeated value;
# this one decides whether a production release is checked, so anything but one plain NODE_ENV is refused.
# Known limit: only the unit's Environment= is read. A mode set through an EnvironmentFile, or a drop-in using one, is not resolved.
bp_service_gate()
{
    local root=$1 want=${2:-} shown line directory=() environment=() other=0 token tokens=() modes=()
    local plain='^[A-Za-z_][A-Za-z0-9_]*=[A-Za-z0-9_./:,@%+=~{}^-]*( [A-Za-z_][A-Za-z0-9_]*=[A-Za-z0-9_./:,@%+=~{}^-]*)*$'
    shown=$(systemctl show project.service -p WorkingDirectory -p Environment) || { echo "project.service is unreadable" >&2; return 1; }
    while IFS= read -r line
    do
        case "$line" in
            WorkingDirectory=*) directory+=("${line#*=}") ;;
            Environment=*) environment+=("${line#*=}") ;;
            *) other=1 ;;
        esac
    done <<< "$shown"
    [[ $other = 0 && ${#directory[@]} -eq 1 && ${#environment[@]} -eq 1 ]] || { echo "project.service answered an unexpected form" >&2; return 1; }
    [[ ${directory[0]} = "$root" ]] || { echo "project.service runs in '${directory[0]}', not in '$root'" >&2; return 1; }
    [[ ${environment[0]} =~ $plain ]] || { echo "the Environment of project.service is not a plain list" >&2; return 1; }
    # Split by read, never by an unquoted expansion: that would match [d]evelopment against file names in the cwd.
    IFS=' ' read -ra tokens <<< "${environment[0]}"
    for token in "${tokens[@]}"
    do
        [[ $token != NODE_ENV=* ]] || modes+=("${token#NODE_ENV=}")
    done
    [[ ${#modes[@]} -eq 1 && ${modes[0]} =~ ^(production|development)$ ]] || { echo "the NODE_ENV of project.service is '${modes[*]}', not production or development" >&2; return 1; }
    [[ -z $want || ${modes[0]} = "$want" ]] || { echo "the NODE_ENV of project.service changed from '$want' to '${modes[0]}'" >&2; return 1; }
    echo "${modes[0]}"
}

# bp_service_reprovision <project> <node> — root, service stopped. Idempotent (install-service-control.sh).
bp_service_reprovision()
{
    local project=$1 node=$2 unit=project.service
    bash "$project/@boilerplate/tooling/install-service-control.sh" "$project" "$unit" "$(systemctl show "$unit" -p User --value)" "$node" "$(bp_service_env "$unit" NODE_ENV)"
}

# bp_service_drift <project> <tooling> — any user: renders with <tooling> (the candidate's
# @boilerplate/tooling) and prints every installed file that differs; returns 1 when one does.
# Resource limits render from the instance's config/service-control.json and this host's size, so an
# edited config is drift as well: the installed unit no longer says what the instance asks for.
bp_service_drift()
{
    local project=$1 tooling=$2 unit=project.service scratch name destination instance identity drift=0
    mkdir -p "$project/runtime/temporary"
    scratch=$(mktemp -d "$project/runtime/temporary/service-control.XXXXXXXX")
    if ! /usr/bin/node "$tooling/render-service-control.mjs" "$project" "$unit" "$(systemctl show "$unit" -p User --value)" "$(bp_service_env "$unit" NODE_BIN)" "$(bp_service_env "$unit" NODE_ENV)" "$scratch" "$tooling/service-control/verb"
    then
        rm -rf -- "$scratch"
        echo "service-control units could not be rendered" >&2
        return 2
    fi
    instance=$(jq -r .instance "$scratch/metadata")
    identity=$(cat "$scratch/identity")
    while IFS= read -r name
    do
        destination=$(bp_service_destination "$name" "$unit" "$instance" "$identity") || { echo "unexpected rendered file: $name"; drift=1; continue; }
        [[ -z $destination ]] && continue
        cmp -s "$scratch/$name" "$destination" || { echo "$destination"; drift=1; }
    done < "$scratch/manifest"
    rm -rf -- "$scratch"
    return "$drift"
}
