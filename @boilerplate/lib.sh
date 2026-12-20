#!/bin/bash

## log to stdout and the file the command we run
function run() {
    echo "# $*"
    "$@"
}

## The version a human should be told, in either checkout role: the framework
## version, extended by the application's own component when the tree has one.
## Root `version` that IS @boilerplate/version (a symlink — the framework repo,
## or a framework-only deployment such as v4-demo) has no application
## component. Same rule as ß.BUILD_VERSION, @boilerplate/starter.sh and
## setuplib.sh's deploy_composed_version; one owner per component, nothing
## declared. The BUMP still writes root `version` — the component this tree
## owns — so bumping and reporting cannot disagree.
function composed_version()
{
    local root="${1:-$PWD}"
    local framework="" application=""
    framework="$(cat "$root/@boilerplate/version" 2> /dev/null)"
    if [ "$(realpath -- "$root/version" 2> /dev/null)" != "$(realpath -- "$root/@boilerplate/version" 2> /dev/null)" ]
    then
        application="$(cat "$root/version" 2> /dev/null)"
    fi
    ## A tree with no framework file at all is not a framework deployment —
    ## these verbs also run against plain repositories (the operator-script
    ## harness drives them against scratch repos). Report what exists rather
    ## than a leading dot.
    if [ -z "$framework" ]
    then
        echo "$application"
    elif [ -n "$application" ]
    then
        echo "$framework:$application"
    else
        echo "$framework"
    fi
}

## Pending changelog entries of one changelog directory, as `<date>/<file>` lines: the files
## @boilerplate/tooling/changelog-entry.sh names (`<YYYYMMDD>T<HHMMSS>Z-….txt`) still lying directly in a
## date folder. Versioned files (`<version>.txt`, the layout before 2026-11-10) and `<version>/` folders
## never match. A missing directory has none (plain repositories commit through git_commit too).
function changelog_pending()
{
    local directory="$1" entry
    [[ -d "$directory" ]] || return 0
    for entry in "$directory"/[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]/[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]T[0-9][0-9][0-9][0-9][0-9][0-9]Z-*.txt
    do
        [[ -f "$entry" ]] && echo "${entry#"$directory"/}"
    done
    return 0
}

## Moves the named pending entries (`<date>/<file>`, from changelog_pending) to `<date>/<version>/<file>`.
## git_commit runs it twice with the same list: on the snapshot it commits, then on the working tree after
## the commit exists, so the tree matches the commit. An entry already gone is skipped; a name already taken
## in the version folder is refused, since overwriting would lose an entry.
function changelog_stamp()
{
    local directory="$1" version="$2" entry target status=0
    shift 2
    for entry in "$@"
    do
        [[ -f "$directory/$entry" ]] || continue
        target="$directory/$(dirname "$entry")/$version/$(basename "$entry")"
        if [[ -e "$target" ]] || ! mkdir -p "$(dirname "$target")" || ! mv "$directory/$entry" "$target"
        then
            echo "changelog entry $entry could not be moved to $target" >&2
            status=1
        fi
    done
    return $status
}

## Migration modules no checkpoint has stamped yet, as `<collection>/<module>` lines: a module directory of a
## `*migration-modules` collection that holds a migration.json and no migration.version
## (@migration-modules/documentation.md, The stamp). With `application` true the framework's own collections
## (@boilerplate/tooling/framework-collections.txt) are left out: in an application checkout they are links into
## the framework, whose own checkpoint stamps them with the framework's version.
function migrations_pending()
{
    local root="$1" application="$2" collection module list="$1/@boilerplate/tooling/framework-collections.txt"
    for collection in "$root"/*migration-modules
    do
        [[ -d "$collection" ]] || continue
        if [[ "$application" == true && -f "$list" ]] && grep -qxF "$(basename "$collection")" "$list"; then continue; fi
        for module in "$collection"/*/
        do
            [[ -f "${module}migration.json" && ! -e "${module}migration.version" ]] && echo "$(basename "$collection")/$(basename "$module")"
        done
    done
    return 0
}

## Writes the version into migration.version of the named modules (from migrations_pending). The version is a label
## for people and the report; whether a migration runs is decided by its completion record alone. Like
## changelog_stamp, git_commit runs it on the snapshot it commits and on the working tree once the commit exists.
## A module that is gone or already stamped is skipped; in the working tree a linked collection is never written.
function migrations_stamp()
{
    local root="$1" version="$2" entry status=0
    shift 2
    for entry in "$@"
    do
        [[ -f "$root/$entry/migration.json" && ! -e "$root/$entry/migration.version" && ! -L "$root/${entry%%/*}" ]] || continue
        if ! echo "$version" > "$root/$entry/migration.version"
        then
            echo "migration module $entry could not be stamped with $version" >&2
            status=1
        fi
    done
    return $status
}

## Calculate the version for a changed snapshot without changing the checkout. The optional fourth
## argument is the framework version an application will see after a pending framework checkpoint.
function checkpoint_next_version()
{
    local repo_root="$1" application="$2" bump="$3" framework_version="${4:-}"
    local current_version cv
    current_version=$(cat version)
    if [[ "$application" == true ]]
    then
        if [[ ! "$current_version" =~ ^[0-9]+$ ]]
        then
            echo "Application version must contain only an integer revision; migrate version before committing." >&2
            return 1
        fi
        ## The revision counts snapshots within one framework version: the first
        ## snapshot on a new framework version is revision 1. The previous
        ## snapshot's framework version is the one HEAD committed; a HEAD
        ## without it (a fresh repository) keeps counting.
        local committed_framework
        committed_framework=$(GIT_DIR="$repo_root/.git" git show HEAD:@boilerplate/version 2> /dev/null) || committed_framework=""
        if [[ -n "$committed_framework" && "$committed_framework" != "${framework_version:-$(cat @boilerplate/version)}" ]]
        then
            cv=1
        else
            cv=$((10#$current_version + 1))
        fi
    else
        if [[ ! "$current_version" =~ ^([0-9]+)\.([0-9]+)\.([0-9]+)$ ]]
        then
            echo "Framework version must be major.minor.patch." >&2
            return 1
        fi
        if [[ "$bump" == "--minor" ]]
        then
            cv="${BASH_REMATCH[1]}.$((10#${BASH_REMATCH[2]} + 1)).0"
        else
            cv="${BASH_REMATCH[1]}.${BASH_REMATCH[2]}.$((10#${BASH_REMATCH[3]} + 1))"
        fi
    fi
    echo "$cv"
}

## Materialize the same flattened files for a checkpoint and its read-only preview. The caller owns
## the empty scratch directory and removes it on failure. Run in the source checkout.
function checkpoint_copy()
{
    local repo_root="$PWD" tmp_dir="$1" application="$2"
    # Combine module-level .gitignore files into one rsync exclude filter.
    # Prune node_modules and migrate: migrate/ is a data dump that contains
    # a stray legacy .gitignore whose unanchored patterns (config, static,
    # *.json) would otherwise leak in and drop real source files from the
    # commit. This combined file is the rsync filter only -- see the note
    # before "git add" below.
    # 2>/dev/null: -L follows symlinks, and the build-output dir ./index (plus other
    # build-time symlinks) may not exist yet when git_commit runs before the Vue build —
    # find would otherwise emit a spurious "find: './index': No such file" to the log.
    find -L . -type d \( -name "node_modules" -o -name "migrate" -o -name "runtime" -o -name "datastore" -o -name ".git" \) -prune -o -type f -name ".gitignore" -exec cat {} + 2>/dev/null > "$tmp_dir/combined.gitignore"

    # Sync files with proper ownership
    # A partial copy must not be committed: a file rsync could not copy (a symlink
    # with no referent, an unreadable file) would be committed as deleted.
    if ! rsync -aL --exclude-from="$tmp_dir/combined.gitignore" --exclude='.git' --exclude='/runtime/' --exclude='/combined.gitignore' . "$tmp_dir"
    then
        echo "Snapshot copy incomplete; nothing committed. Fix or remove the paths rsync named above." >&2
        return 1
    fi
    unlink "$tmp_dir/combined.gitignore" || return 1
    if [[ "$application" == false && -f "$repo_root/@boilerplate/version" ]]
    then
        ln -sf @boilerplate/version "$tmp_dir/version" || return 1
    fi
}

## Commit the working tree. COMMIT ONLY — publishing is git_push_if_needed, a
## separate verb the explicit publishing paths call. The two used to be one
## function, which is how `deploy_publish` (setuplib.sh) ended up reaching a
## network operation it never asked for.
##
## Returns non-zero when the COMMIT failed. "Nothing to commit" is not a
## failure: it is the normal state of a tree the coordinator already committed.
##
## `git_commit --minor` steps the framework's minor and resets its patch
## (0.4.354 → 0.5.0). An application has no minor of its own: its version
## follows the framework, so there the request is refused with status 2 before
## anything is written, and checkpoint.sh then skips publishing too.
function git_commit() {
    # Remember the repo root
    local repo_root="$PWD"
    local commit_failed=false
    local bump="${1:-}"

    if [[ -n "$bump" && "$bump" != "--minor" ]]
    then
        echo "git_commit: unknown argument '$bump'" >&2
        return 2
    fi

    if [[ $UID -eq 0 ]]
    then
        echo "Git operations must run as codepad; use the checkpoint.sh or commit.sh entry point" >&2
        return 1
    fi

    local application=false
    if [[ -f @boilerplate/version && "$(realpath -m version)" != "$(realpath @boilerplate/version)" ]]
    then
        application=true
    fi
    if [[ "$bump" == "--minor" && "$application" == true ]]
    then
        echo "--minor refused: this instance has no minor version of its own; it follows the framework ($(cat @boilerplate/version)). Nothing was changed." >&2
        return 2
    fi
    if [[ ! -f version ]]
    then
        if [[ "$application" == true ]]
        then
            echo 0 > version
        else
            echo 0.0.0 > version
        fi
    fi
    local cv
    cv=$(checkpoint_next_version "$repo_root" "$application" "$bump") || return 1
    local success=false
    
    # Initialize .gitignore if it doesn't exist
    if ! [[ -f .gitignore ]]; then
        echo "Init .gitignore"
        echo '' > .gitignore
    fi
    
    # Initialize git repository if needed
    if ! [[ -d .git ]]; then
        echo "Init git repository"
        git init -b main
    fi
    
    # Create and secure temporary directory
    mkdir -p "$repo_root/runtime/temporary"
    tmp_dir=$(mktemp -d "$repo_root/runtime/temporary/git-commit.XXXXXX")
    if [[ ! -d "$tmp_dir" ]]; then
        echo "Error: Failed to create temporary directory"
        return 1
    fi
    
    chmod 700 "$tmp_dir"

    if ! checkpoint_copy "$tmp_dir" "$application"
    then
        rm -rf "$tmp_dir"
        return 1
    fi
    # Configure git safety
    git config --global --add safe.directory "$tmp_dir"
        
    # Set GIT_DIR and GIT_WORK_TREE to point to the original .git directory and the temporary directory, respectively
    export GIT_DIR="$PWD/.git"
    export GIT_WORK_TREE="$tmp_dir"
    
    # Navigate to temporary directory and perform git operations
    pushd "$tmp_dir" > /dev/null || {
        echo "Error: Failed to change to temporary directory"
        rm -rf "$tmp_dir"
        return 1
    }
    
    # Perform git operations
    # NOTE: combined.gitignore is the rsync exclude filter ONLY. It must not
    # overwrite the working .gitignore -- the find above also cats the repo's
    # own root .gitignore, so writing the combined blob back would make the
    # committed .gitignore accumulate a duplicate copy of every module
    # .gitignore on every run. The repo's hand-maintained .gitignore was
    # already rsynced into the temp tree and is the source of truth.

    git add .
    # Check if any files are staged. A --minor step is a deliberate version change, so it is
    # committed on an unchanged tree too: a green full verification steps the minor even when
    # every delivery it covers was already checkpointed (owner, 2026-11-19).
    if [ -n "$(git diff --name-only --cached)" ] || [[ "$bump" == "--minor" ]]; then

        # Increase the version. A number that cannot be written must not be
        # committed: the commit message and the committed version file would
        # disagree, and every later run would reuse the same number.
        local version_written=true
        echo "$cv" > "$tmp_dir/version" || version_written=false
        if [[ "$application" == false && -f "$repo_root/@boilerplate/version" ]]
        then
            echo "$cv" > "$tmp_dir/@boilerplate/version" || version_written=false
            ln -sf @boilerplate/version "$tmp_dir/version"
        fi
        local commit_version
        commit_version=$(composed_version "$tmp_dir")
        if [[ "$application" == false ]]
        then
            commit_version="$cv"
        fi

        ## Pending changelog entries get the version this commit carries, in the snapshot
        ## now and in the working tree only once the commit exists (changelog_stamp).
        local changelog_root="changelog" changelog_entries=()
        [[ "$application" == false ]] && changelog_root="@boilerplate/documentation/changelog"
        mapfile -t changelog_entries < <(changelog_pending "$tmp_dir/$changelog_root")
        changelog_stamp "$tmp_dir/$changelog_root" "${commit_version//:/-}" "${changelog_entries[@]}" || version_written=false
        ## Unstamped migration modules get the same version, the same way: snapshot now, working tree after the commit.
        local migration_modules=()
        mapfile -t migration_modules < <(migrations_pending "$tmp_dir" "$application")
        migrations_stamp "$tmp_dir" "$commit_version" "${migration_modules[@]}" || version_written=false

        # Commit and set success if other files are staged
        git add .

        # Set identity at commit level using environment variables
        USER_NAME="${USER_NAME:-${USER:-$(whoami)}}"
    	HOSTNAME="${HOSTNAME:-$(hostname)}"

        # Attempt the commit with identity set at commit level
        if [[ "$version_written" == false ]]
        then
            commit_failed=true
            echo "Version $cv could not be written, or the changelog entries or migration modules not stamped; nothing committed." >&2
        elif GIT_AUTHOR_NAME="$USER_NAME" \
           GIT_AUTHOR_EMAIL="$USER_NAME@$HOSTNAME" \
           GIT_COMMITTER_NAME="$USER_NAME" \
           GIT_COMMITTER_EMAIL="$USER_NAME@$HOSTNAME" \
           git commit -m "$commit_version"; then

            success=true
        else
            success=false
            commit_failed=true
            echo "Git commit failed"
        fi
    else
        echo "No files changed. $(composed_version "$repo_root") - nothing to commit."
    fi

    if [[ "$success" == true ]]; then
        if echo "$cv" > "$repo_root/version"
        then
            echo "Git commit success. Current Version: $(composed_version "$repo_root")"
        else
            commit_failed=true
            echo "Committed $commit_version, but $repo_root/version could not be updated; fix it before the next checkpoint." >&2
        fi
        ## Exactly the entries the commit stamped: one that arrived after the snapshot stays pending for the next.
        if ! changelog_stamp "$repo_root/$changelog_root" "${commit_version//:/-}" "${changelog_entries[@]}"
        then
            commit_failed=true
            echo "Committed $commit_version, but its changelog entries could not be moved under $changelog_root/<date>/${commit_version//:/-}/; move them by hand as committed." >&2
        fi
        if ! migrations_stamp "$repo_root" "$commit_version" "${migration_modules[@]}"
        then
            commit_failed=true
            echo "Committed $commit_version, but its migration modules could not be stamped in the working tree; write $commit_version into their migration.version by hand as committed." >&2
        fi
    fi

    # Cleanup
    popd > /dev/null
    git config --global --unset safe.directory "$tmp_dir"
  	rm -rf "$tmp_dir"

    unset GIT_DIR
    unset GIT_WORK_TREE

    ## Whether THIS run created a commit. git_push_if_needed reads it to pick the
    ## accurate push-failure text — "commit created but not pushed" and "commits
    ## already here and still not pushed" are different situations for the
    ## operator, and the old single text could only describe the first.
    export GIT_COMMIT_CREATED="$success"

    [[ "$commit_failed" == true ]] && return 1
    return 0
}

## Publish the current branch whenever the REFS say it is not published —
## whether or not this run created a commit.
##
## The push used to live inside git_commit's "something was staged" branch, so
## an already-committed tree printed "nothing to commit" and returned without
## pushing: the tool named push could not publish an existing commit. That is
## now the normal case, since the coordinator commits when a goal is accepted.
##
## Decision, destination and message all come from the SAME configured upstream,
## so they cannot disagree with each other. No fetch: an operator offline must
## not hang, and the local refs are what "have I published this?" is about.
##
## Called ONLY by the explicit publishing verbs — @boilerplate/checkpoint.sh and
## `commit.sh push`. setuplib.sh's deploy_publish calls
## @boilerplate/commit.sh with no argument and therefore still contacts no
## network, whatever origin's reachability.
function git_push_if_needed()
{
    local repo_root="$PWD"
    local status

    if [[ ! -d "$repo_root/.git" ]]
    then
        echo "no git repository in $repo_root — nothing to publish."
        return 0
    fi

    if [[ $UID -eq 0 ]]
    then
        echo "Git publication must run as codepad" >&2
        return 1
    fi

    ## Explicit project context; Git always runs under the runtime owner.
    export GIT_DIR="$repo_root/.git"
    export GIT_WORK_TREE="$repo_root"

    git_publish_decide
    status=$?

    unset GIT_DIR
    unset GIT_WORK_TREE
    return $status
}

## The decision half of git_push_if_needed, factored out so the GIT_DIR context
## is established and torn down in exactly one place. Not a public verb.
##
## `branch.<b>.remote` may legally hold a URL (push still behaves sanely) or `.`
## for local tracking (meaningless to push, and not a configuration this project
## uses) — not worth a branch in the state model, but worth knowing.
function git_publish_decide()
{
    local branch remote merge upstream counts ahead behind

    branch=$(git rev-parse --abbrev-ref HEAD 2> /dev/null)
    if [[ -z "$branch" || "$branch" == "HEAD" ]]
    then
        echo "detached HEAD — not publishing; check out a branch first."
        return 1
    fi

    remote=$(git config --get "branch.$branch.remote")
    merge=$(git config --get "branch.$branch.merge")

    if [[ -z "$remote" || -z "$merge" ]]
    then
        ## "No upstream" and "no remote" are different states and the operator's
        ## next action differs — the first is a first publish, the second is
        ## "there is nowhere to publish to".
        if ! git remote | grep -q .
        then
            echo "no remote configured — nothing to publish."
            return 0
        fi
        if ! git remote | grep -qx "origin"
        then
            echo "no upstream for '$branch', and no remote named 'origin' (remotes: $(git remote | tr '\n' ' '))."
            echo "  configure the destination once: git push --set-upstream <remote> $branch"
            return 1
        fi
        upstream="origin/$branch"
        echo "no upstream for '$branch' — first publish to origin."
        git_publish_run --set-upstream origin "$branch"
        return $?
    fi

    upstream="$remote/${merge#refs/heads/}"

    if ! git rev-parse --verify --quiet "@{u}" > /dev/null
    then
        echo "upstream $upstream is configured but has no local tracking ref — publishing '$branch'."
        git_publish_run --set-upstream "$remote" "HEAD:$merge"
        return $?
    fi

    counts=$(git rev-list --left-right --count "@{u}...HEAD" 2> /dev/null)
    behind=$(awk '{ print $1 }' <<< "$counts")
    ahead=$(awk '{ print $2 }' <<< "$counts")

    if [[ -z "$ahead" || -z "$behind" ]]
    then
        echo "could not compare '$branch' with $upstream — not publishing."
        return 1
    fi

    if [[ "$ahead" -gt 0 && "$behind" -gt 0 ]]
    then
        echo "diverged from $upstream (ahead $ahead, behind $behind) — reconcile manually; a push would be rejected."
        return 1
    fi

    if [[ "$ahead" -eq 0 ]]
    then
        if [[ "$behind" -gt 0 ]]
        then
            echo "nothing local to publish — HEAD is $behind behind $upstream."
            return 0
        fi
        ## Nothing to commit AND nothing to push is SUCCESS. Publishing is
        ## idempotent; an operator who runs it twice has not failed.
        echo "already published: $(composed_version "$repo_root") — $upstream matches HEAD."
        return 0
    fi

    echo "publishing $ahead commit(s) to $upstream"
    git_publish_run "$remote" "HEAD:$merge"
    return $?
}

## The push itself, carrying issue #015's property: a failed push is NEVER
## reported as success, and the warning says which state the failure left behind.
function git_publish_run()
{
    if git push "$@"
    then
        return 0
    fi

    if [[ "${GIT_COMMIT_CREATED:-false}" == true ]]
    then
        echo "WARNING: commit $(composed_version "$repo_root") created locally but PUSH FAILED — re-run push or push manually."
        echo "NOTE: version bumped and commit created, but the PUSH did not reach origin — the deploy target is NOT updated."
    else
        echo "WARNING: local commits exist but PUSH FAILED — ${upstream:-the upstream} not updated. Re-run push or push manually."
    fi
    return 1
}

