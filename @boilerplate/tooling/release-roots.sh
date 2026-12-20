#!/bin/bash
# Receipt roots as the deploy scripts handle them (deploy-release.sh, quick-deploy.sh, rollback-release.sh source it),
# run from the deployment project root. A root is a collection, a root file, or a file the release carries inside a
# directory it does not own (release-scope.mjs applicationManifests: frontend/package.json): such a root names one
# file under a parent the host keeps, so its parent is created on demand and never replaced or mirrored.
#
# bp_root_check NAME     0 when NAME is safe to write: one or more [A-Za-z0-9@._-] segments, none "." or "..", and
#                        neither NAME nor any parent below the project root is a symlink; 1 with a reason otherwise.
# bp_root_parent NAME    the parent directory of NAME relative to the project root, "." for a top-level root.
#                        Backups mirror it (<backup>/code/<parent>/), so a carried file is stored and restored under
#                        its own path instead of being flattened into code/.

bp_root_check()
{
    local name=$1 prefix='' part
    [[ $name =~ ^[A-Za-z0-9@._-]+(/[A-Za-z0-9@._-]+)*$ ]] || { echo "Unsafe deployment root: $name" >&2; return 1; }
    local IFS=/
    for part in $name
    do
        [[ $part != . && $part != .. ]] || { echo "Unsafe deployment root: $name" >&2; return 1; }
        prefix=${prefix:+$prefix/}$part
        [[ ! -L $prefix ]] || { echo "Unexpected destination symlink: $prefix" >&2; return 1; }
    done
}

bp_root_parent()
{
    [[ $1 == */* ]] && printf '%s\n' "${1%/*}" || printf '.\n'
}
