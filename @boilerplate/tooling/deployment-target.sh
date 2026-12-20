#!/bin/bash
# Resolves a deployment name to the host and instance root the application's root deployments.txt declares for it.
# Sourced, never run: hmr.sh (resolve_target), deploy-release.sh, quick-deploy.sh and rollback-release.sh (resolve_deploy_target).
# The caller defines SOURCE (the application checkout) and fail(); the result is HOST, PROJECT and TARGET_NAME (the
# matched row's name). What the operator's SSH configuration, DNS or routing makes of the declared host name is not
# covered by these checks.

# Decision: the target comes from the application's deployments.txt, the per-application deployment list the framework
# already reads (migrations-report.mjs), so hosts and roots stay out of framework source and every application names
# its own. A target matches a row by its name, or, when no row has that name, by the first label of the row's host
# (`devstage` finds `stage codepad@devstage.example.org …`): the row names stay migrations-report's labels, and the
# environment names users type keep working without a second column. Two host matches are refused, never guessed.
# The callers connect to "codepad@$HOST" and rsync to "codepad@$HOST:<path>", so the ssh target's user must be codepad
# or absent, and an IPv6 literal (which rsync would split at its first colon) is refused.
resolve_target()
{
    local want="$1" file="$SOURCE/deployments.txt" raw name target root extra line=0 row="" hits=()
    [[ -f "$file" ]] || fail "no deployment '$want': $file is missing (expected one '<name> <ssh target> <instance root>' line per deployment)"
    while IFS= read -r raw || [[ -n "$raw" ]]
    do
        line=$((line + 1))
        raw="${raw%$'\r'}"
        raw="${raw%%#*}"
        read -r name target _ <<< "$raw"
        [[ -n "$name" ]] || continue
        if [[ "$name" == "$want" ]]
        then
            row="$line:$raw"
            break
        fi
        target="${target#*@}"
        [[ "${target%%.*}" != "$want" ]] || hits+=("$line:$raw")
    done < "$file"
    if [[ -z "$row" ]]
    then
        [[ ${#hits[@]} -gt 0 ]] || fail "no deployment '$want' in $file (expected a '$want <ssh target> <instance root>' line, or a row whose host starts with '$want.')"
        [[ ${#hits[@]} -eq 1 ]] || fail "deployment '$want' is ambiguous in $file: the hosts of lines ${hits[*]%%:*} all start with '$want.'; add a '$want …' line"
        row="${hits[0]}"
    fi
    line="${row%%:*}"
    read -r name target root extra <<< "${row#*:}"
    local where="deployment '$want' ($file:$line)"
    # Only a line-ending CR is stripped above; one inside the line is a malformed row, as for migrations-report.mjs.
    [[ "${row#*:}" != *$'\r'* ]] || fail "$where: carriage return inside the line"
    [[ -n "$root" && -z "$extra" ]] || fail "$where: expected <name> <ssh target> <instance root>"
    [[ "$target" != *@* || "$target" == codepad@* ]] || fail "$where: ${0##*/} connects as codepad, not as '${target%%@*}'"
    HOST="${target#codepad@}"
    [[ "$HOST" != *@* ]] || fail "$where: the ssh target '$target' names more than one user; ${0##*/} connects as codepad"
    [[ -n "$HOST" ]] || fail "$where: the ssh target '$target' names no host"
    [[ "$HOST" != *[:/]* ]] || fail "$where: '$HOST' is not a host name; for an IPv6 address use an ssh config Host alias"
    [[ "$root" == /* ]] || fail "$where: the instance root '$root' is not an absolute path"
    PROJECT="$root"
    TARGET_NAME="$name"
}

# The deploy scripts' stricter form: what resolve_target takes, hmr.sh takes too, but a deployment also refuses a file
# that could be read in more than one way. Bash drops NUL bytes and a CR can pass for a line end, so either would let
# one line hide another; a second line of the same name makes the first match a guess, whatever its other columns hold.
# The host and root reach remote shell commands, so only characters no shell interprets pass.
resolve_deploy_target()
{
    local want="$1" file="$SOURCE/deployments.txt" raw name line=0 named=()
    if [[ -f "$file" ]]
    then
        [[ -r "$file" ]] || fail "deployment '$want': $file is not readable"
        [[ $(tr -d '\000' < "$file" | wc -c) -eq $(wc -c < "$file") ]] || fail "deployment '$want': $file holds a NUL byte"
        [[ $(sed 's/\r$//' "$file" | tr -dc '\r' | wc -c) -eq 0 ]] || fail "deployment '$want': $file holds a carriage return inside a line"
    fi
    resolve_target "$want"
    while IFS= read -r raw || [[ -n "$raw" ]]
    do
        line=$((line + 1))
        raw="${raw%$'\r'}"
        read -r name _ <<< "${raw%%#*}"
        [[ -z "$name" || ( "$name" != "$want" && "$name" != "$TARGET_NAME" ) ]] || named+=("$line")
    done < "$file"
    [[ ${#named[@]} -eq 1 ]] || fail "deployment '$want' is ambiguous in $file: lines ${named[*]} carry its name"
    [[ "$HOST" =~ ^[A-Za-z0-9_][A-Za-z0-9._-]*$ && "$PROJECT" =~ ^[A-Za-z0-9._/@+:,=%-]+$ ]] || fail "deployment '$want' in $file: the host '$HOST' or the instance root '$PROJECT' holds an unsafe character"
}
