#!/bin/bash
## Regression harness for the operator scripts' publishing logic.
##
## Usage: bash @boilerplate/tooling/operator-script-check.sh <scratch-dir>
##
## Exercises @boilerplate/lib.sh's git_commit / git_push_if_needed /
## service control against SCRATCH repositories with a local bare origin — no
## network, no root, no forbidden script. This repository's own .git is never
## touched: lib.sh scopes every git call with an explicit GIT_DIR of the repo it
## was invoked for, and every case runs in its own subshell under <scratch-dir>.
##
## The defect this pins: the push used to live inside git_commit's "something
## was staged" branch, so a tree that was ALREADY committed printed "nothing to
## commit" and returned without pushing (case 2). Against the pre-fix lib.sh,
## cases 2 and 4 fail.
##
## Entry-point wiring is exercised in a scratch tree with a stub library, so no
## real application lifecycle or network operation is reachable.
##
## Cases 10 and 11 pin the step-8 audit findings: an unknown positional must not
## reach the escalation (it used to become a silent commit-only pass), and
## ready.sh must not read a missing thread registry as a healthy empty set.
##
## Cases 14–21 pin audit 606: deploy and install failures name their line,
## hand-offs start in the project, package install scripts run only by review,
## and the ZeroTier token copy stays a stdin write.
##
## Case 13d3 pins that git_commit stamps unstamped migration modules (migration.version).
##
## Cases 13d–13e pin `checkpoint.sh --minor`: the framework steps its minor and
## resets the patch, on an unchanged checkout too (13d1); an instance refuses it
## and changes and publishes nothing.
##
## Case 22 pins that a failed package install in a module dnf.sh fails the
## release before dependencies (deploy-release.sh's system-packages block).
##
## Case 23 pins that install.sh takes the instance root from its own location.
##
## Case 24 runs test-deployment-target.sh: the deploy scripts' target and unit mode.
##
## Driven by @system-modules/tester@dev/selftest@worker/operator-script-check.mjs.
##
## Note: git_commit adds and unsets a `git config --global safe.directory` entry
## for its own temp worktree. GIT_CONFIG_GLOBAL points git's global config at a
## file under <scratch-dir>, so those writes never reach the user's ~/.gitconfig
## (a killed run leaves nothing behind) and the harness touches nothing outside
## its scratch: the selftest declares it `isolated` on that basis. Every commit
## the cases make passes its identity explicitly, so no global setting is needed.

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
LIB="$ROOT/@boilerplate/lib.sh"

SCRATCH="${1:-}"
if [[ -z "$SCRATCH" ]]
then
	echo "usage: bash @boilerplate/tooling/operator-script-check.sh <scratch-dir>" >&2
	exit 1
fi
mkdir -p "$SCRATCH" || exit 1
SCRATCH=$(cd "$SCRATCH" && pwd -P) || exit 1
export GIT_CONFIG_GLOBAL="$SCRATCH/gitconfig"

failed=0

check()
{
	local name="$1" ok="$2" detail="$3"

	if [[ "$ok" == "1" ]]
	then
		echo "  ok   $name"
	else
		failed=1
		echo "  FAIL $name"
		printf '%s\n' "$detail" | sed 's/^/       /'
	fi
}

## A case this user cannot exercise. The selftest counts the `check "` call sites
## in this file and requires one `ok` or `skip` line per site, so every call site
## runs exactly once (no `check` inside a loop) and every skipped one calls this.
skip()
{
	echo "  skip $1 ($2)"
}

## A scratch repo with a local bare origin and one published commit on main.
make_repo()
{
	local dir="$SCRATCH/$1"

	rm -rf "$dir"
	mkdir -p "$dir/work"
	git init -q --bare "$dir/origin.git" || return 1
	(
		cd "$dir/work" || exit 1
		git init -q -b main . || exit 1
		echo "0.0.0" > version
		## git_commit writes its rsync exclude filter INTO the temp work tree,
		## which is also GIT_WORK_TREE — the real repository ignores it
		## (.gitignore:61) and a fixture that does not would stage it and turn
		## every "clean tree" case into a commit.
		echo "combined.gitignore" > .gitignore
		echo "seed" > file.txt
		git add . || exit 1
		git -c user.name=harness -c user.email=harness@localhost commit -qm seed || exit 1
		git remote add origin "$dir/origin.git" || exit 1
		git push -q --set-upstream origin main || exit 1
	) || return 1
	printf '%s\n' "$dir"
}

origin_head()
{
	git --git-dir="$1/origin.git" rev-parse main 2> /dev/null
}

local_head()
{
	git --git-dir="$1/work/.git" rev-parse main 2> /dev/null
}

## An `ssh` that records what it was asked to run and exits with a chosen status,
## placed first on PATH. This is how the escalation branches are reachable
## without a root ssh — and how "did the publish intent survive the hop?" becomes
## an assertion rather than a reading of the code.
stub_ssh()
{
	local dir="$SCRATCH/$1" code="$2"

	rm -rf "$dir"
	mkdir -p "$dir/bin"
	{
		echo '#!/bin/bash'
		echo "printf '%s\\n' \"\$*\" >> \"$dir/ssh.log\""
		echo "exit $code"
	} > "$dir/bin/ssh"
	chmod +x "$dir/bin/ssh"
	printf '%s\n' "$dir"
}

echo "operator-script-check: $SCRATCH"

## Case 24 only reads the scripts. Its repositories, transport stubs and Git
## configuration are private. On an early fixture failure, wait for the other
## process before the caller removes the scratch directory.
if [[ "$(id -un)" = codepad ]]
then
	GIT_CONFIG_GLOBAL="$SCRATCH/c24.gitconfig" bash "$ROOT/@boilerplate/tooling/test-deployment-target.sh" "$SCRATCH/c24" > "$SCRATCH/c24.log" 2>&1 &
	target_check_pid=$!
	trap 'wait "$target_check_pid" || :' EXIT
fi

## 1. A dirty tree: git_commit creates the commit, git_push_if_needed publishes it.
dir=$(make_repo c1) || { echo "fixture c1 failed"; exit 1; }
before=$(origin_head "$dir")
out=$(
	exec 2>&1
	cd "$dir/work" || exit 1
	echo "change" >> file.txt
	source "$LIB"
	git_commit
	git_push_if_needed
)
rc=$?
after=$(origin_head "$dir")
ok=0
[[ $rc -eq 0 && "$before" != "$after" && "$after" == "$(local_head "$dir")" ]] && ok=1
check "a dirty tree is committed and published" "$ok" "exit $rc, origin $before -> $after, local $(local_head "$dir")
$out"

## 2. THE REGRESSION. A clean tree that is AHEAD of origin: nothing to commit,
##    and the commit that already exists must still be published.
dir=$(make_repo c2) || { echo "fixture c2 failed"; exit 1; }
(
	cd "$dir/work" || exit 1
	echo "already committed" >> file.txt
	git add .
	git -c user.name=harness -c user.email=harness@localhost commit -qm "made earlier"
) || exit 1
before=$(origin_head "$dir")
expected=$(local_head "$dir")
out=$(
	exec 2>&1
	cd "$dir/work" || exit 1
	source "$LIB"
	git_commit
	git_push_if_needed
)
rc=$?
after=$(origin_head "$dir")
ok=0
[[ $rc -eq 0 && "$after" == "$expected" && "$expected" == "$(local_head "$dir")" ]] && ok=1
check "a clean tree ahead of origin is published, with no new commit" "$ok" "exit $rc, origin $before -> $after, expected $expected, local now $(local_head "$dir")
$out"

## 3. In sync: nothing to commit AND nothing to push is SUCCESS, and both facts
##    are stated truthfully. Also the AC6 typo.
dir=$(make_repo c3) || { echo "fixture c3 failed"; exit 1; }
out=$(
	exec 2>&1
	cd "$dir/work" || exit 1
	source "$LIB"
	git_commit
	git_push_if_needed
)
rc=$?
ok=0
[[ $rc -eq 0 ]] \
	&& grep -q "No files changed" <<< "$out" \
	&& ! grep -q "chaged" <<< "$out" \
	&& grep -q "already published" <<< "$out" && ok=1
check "in sync: 'No files changed' and 'already published', exit 0" "$ok" "exit $rc
$out"

## 4. Issue #015 from the AHEAD state: the push is attempted, it fails, and the
##    failure is never reported as success. The ref state is arranged BEFORE the
##    URL is broken, so the ahead-count (a local ref) survives.
dir=$(make_repo c4) || { echo "fixture c4 failed"; exit 1; }
(
	cd "$dir/work" || exit 1
	echo "unpublished" >> file.txt
	git add .
	git -c user.name=harness -c user.email=harness@localhost commit -qm "made earlier"
	git remote set-url origin "$dir/no-such-origin.git"
) || exit 1
out=$(
	exec 2>&1
	cd "$dir/work" || exit 1
	source "$LIB"
	git_commit
	git_push_if_needed
)
rc=$?
ok=0
[[ $rc -ne 0 ]] \
	&& grep -q "local commits exist but PUSH FAILED" <<< "$out" && ok=1
check "a failed push from an ahead state is reported as a failure" "$ok" "exit $rc
$out"

## 5–9. Security boundaries and root-free entry-point wiring. These cases are
## source/generator guards; no real service, root shell or publication is run.
out=$(node --input-type=module - "$ROOT" <<'NODE'
const root = process.argv[2];
// The selftest reads the rule as module code does, from ß.SERVICE_CONTROL, which thread.mjs publishes;
// this plain process has no thread, so it installs the same core module there first.
globalThis.ß = { SERVICE_CONTROL: Object.freeze({ ...(await import(root + "/@boilerplate/core/service-control.mjs")) }) };
const test = await import(root + "/@system-modules/tester@dev/selftest@worker/service-control-contract.mjs");
test.default();
NODE
)
rc=$?
ok=0
[[ $rc -eq 0 ]] && ok=1
check "service policy and root-free Git/restart boundary" "$ok" "$out"

## 10. An unknown positional is REJECTED before the escalation, not carried
##     through it into a commit-only pass that exits 0. The stub ssh exits 3, so
##     a regression here is a visible 3 rather than a commit of this repository:
##     unknown arguments must never reach an external command.
##     The script is driven from a SCRATCH repo carrying a `@boilerplate`
##     symlink, so its relative `source` resolves while `git_commit`'s $PWD can
##     only ever be the throwaway tree — this repository is unreachable from
##     this case under any UID.
dir=$(stub_ssh c10 3)
repo=$(make_repo c10-repo) || { echo "fixture c10-repo failed"; exit 1; }
ln -sfn "$ROOT/@boilerplate" "$repo/work/@boilerplate"
out=$(
	exec 2>&1
	cd "$repo/work" || exit 1
	PATH="$dir/bin:$PATH"
	bash "$ROOT/@boilerplate/commit.sh" --push
)
rc=$?
recorded=$(cat "$dir/ssh.log" 2> /dev/null)
ok=0
[[ $rc -eq 1 ]] \
	&& grep -q "unknown argument '--push'" <<< "$out" \
	&& [[ -z "$recorded" ]] && ok=1
check "commit.sh rejects an unknown argument before escalating" "$ok" "exit $rc, ssh saw: '$recorded'
$out"

## 11. ready.sh's thread half must not treat a missing thread registry as a
##     healthy empty set. var/threads.list is the only answer to "which threads
##     are configured"; without it, zero rows iterated is UNKNOWN, not "ok".
dir="$SCRATCH/c11"
rm -rf "$dir"
mkdir -p "$dir/runtime/processes/cli" "$dir/@boilerplate"
printf '0.0.0-fixture\n' > "$dir/@boilerplate/version"
printf '#!/bin/bash\nexit 1\n' > "$dir/runtime/processes/cli/DEMO.worker"
chmod +x "$dir/runtime/processes/cli/DEMO.worker"
out=$(
	exec 2>&1
	READY_ROOT="$dir" bash "$ROOT/@boilerplate/tooling/ready.sh"
)
rc=$?
ok=0
[[ $rc -ne 0 ]] \
	&& grep -q "^threads: *UNKNOWN" <<< "$out" \
	&& ! grep -qE "threads (ok|proved)" <<< "$out" \
	&& ! grep -q "^verdict: *READY" <<< "$out" && ok=1
check "a missing thread registry is UNKNOWN, not a healthy empty set" "$ok" "exit $rc
$out"

## 12. Application checkouts link framework collections, but commits must contain
## real files. A later edit behind the link must also be visible to git_commit.
repo=$(make_repo c12-repo) || { echo "fixture c12-repo failed"; exit 1; }
mkdir -p "$repo/shared"
printf 'first source\n' > "$repo/shared/source.txt"
ln -s "$repo/shared" "$repo/work/framework"
out=$(
    exec 2>&1
    cd "$repo/work" || exit 1
    source "$LIB"
    git_commit || exit 1
    [[ "$(git ls-tree HEAD framework)" == 040000* ]] || exit 1
    [[ "$(git show HEAD:framework/source.txt)" == 'first source' ]] || exit 1
    printf 'updated source\n' > "$repo/shared/source.txt"
    git_commit || exit 1
    [[ "$(git show HEAD:framework/source.txt)" == 'updated source' ]] || exit 1
    [[ -L framework ]] || exit 1
)
rc=$?
ok=0
[[ $rc -eq 0 ]] && ok=1
check "git_commit snapshots symlink targets as real files and detects target edits" "$ok" "$out"

## 13. Framework and application version ownership and snapshot messages.
repo=$(make_repo c13-repo) || exit 1
out=$(
    exec 2>&1
    cd "$repo/work" || exit 1
    source "$LIB"
    mkdir @boilerplate
    echo 0.4.127 > @boilerplate/version
    echo 2 > version
    git_commit || exit 1
    [[ "$(git log -1 --format=%s)" == 0.4.127:3 ]] || exit 1
    [[ "$(cat @boilerplate/version)" == 0.4.127 ]] || exit 1
    before=$(git rev-parse HEAD)
    git_commit || exit 1
    [[ "$(git rev-parse HEAD)" == "$before" ]] || exit 1
    echo 0.4.128 > @boilerplate/version
    git_commit || exit 1
    [[ "$(git log -1 --format=%s)" == 0.4.128:1 ]] || exit 1
    echo change > file.txt
    git_commit || exit 1
    [[ "$(git log -1 --format=%s)" == 0.4.128:2 ]] || exit 1
    ln -sf @boilerplate/version version
    git_commit || exit 1
    [[ "$(git log -1 --format=%s)" == 0.4.129 ]] || exit 1
    [[ "$(git show HEAD:@boilerplate/version)" == 0.4.129 ]] || exit 1
    [[ "$(git ls-tree HEAD version)" == 120000* ]] || exit 1
    before=$(git rev-parse HEAD)
    git_commit || exit 1
    [[ "$(git rev-parse HEAD)" == "$before" ]] || exit 1
)
rc=$?
ok=0
[[ $rc -eq 0 ]] && ok=1
check "application revisions restart per framework version; framework patch versions commit and compose correctly" "$ok" "$out"

## 13b. An unwritable version file refuses the snapshot. It used to commit under the
## next number while the file kept the old one, so every later run reused that
## number. A devpanel export once made framework files 0444 through a symlink.
## Root ignores the mode, so the case only proves anything as a regular user.
if [[ $UID -ne 0 ]]
then
    repo=$(make_repo c13b-repo) || exit 1
    out=$(
        exec 2>&1
        cd "$repo/work" || exit 1
        source "$LIB"
        mkdir @boilerplate
        echo 0.4.127 > @boilerplate/version
        ln -sf @boilerplate/version version
        git_commit || exit 1
        before=$(git rev-parse HEAD)
        chmod 444 @boilerplate/version
        echo change > file.txt
        git_commit && exit 1
        [[ "$(git rev-parse HEAD)" == "$before" ]] || exit 1
        [[ "$(cat @boilerplate/version)" == 0.4.128 ]] || exit 1
    )
    rc=$?
    ok=0
    [[ $rc -eq 0 ]] && ok=1
    check "an unwritable version file refuses the snapshot instead of reusing its number" "$ok" "$out"
else
    skip "an unwritable version file refuses the snapshot instead of reusing its number" "root ignores the file mode"
fi

## 13c. A path rsync cannot copy refuses the snapshot: a tracked file behind a
## symlink with no referent would otherwise be committed as deleted.
repo=$(make_repo c13c-repo) || exit 1
out=$(
    exec 2>&1
    cd "$repo/work" || exit 1
    source "$LIB"
    before=$(git rev-parse HEAD)
    echo change > file.txt
    ln -s "$repo/missing" dangling
    git_commit && exit 1
    [[ "$(git rev-parse HEAD)" == "$before" ]] || exit 1
)
rc=$?
ok=0
[[ $rc -eq 0 ]] && ok=1
check "a symlink with no referent refuses the snapshot instead of committing a partial tree" "$ok" "$out"

## 13d. `--minor` in a framework checkout steps the minor and resets the patch;
## the next plain snapshot steps the patch again.
repo=$(make_repo c13d-repo) || exit 1
out=$(
    exec 2>&1
    cd "$repo/work" || exit 1
    source "$LIB"
    mkdir @boilerplate
    echo 0.4.354 > @boilerplate/version
    ln -sf @boilerplate/version version
    git add . && git -c user.name=harness -c user.email=harness@localhost commit -qm 0.4.354 || exit 1
    echo minor > file.txt
    git_commit --minor || exit 1
    echo "after --minor: $(git log -1 --format=%s)"
    [[ "$(git log -1 --format=%s)" == 0.5.0 ]] || exit 1
    [[ "$(cat @boilerplate/version)" == 0.5.0 ]] || exit 1
    [[ "$(git show HEAD:@boilerplate/version)" == 0.5.0 ]] || exit 1
    [[ "$(git ls-tree HEAD version)" == 120000* ]] || exit 1
    echo patch > file.txt
    git_commit || exit 1
    echo "after default: $(git log -1 --format=%s)"
    [[ "$(git log -1 --format=%s)" == 0.5.1 ]] || exit 1
)
rc=$?
ok=0
[[ $rc -eq 0 ]] && ok=1
check "framework --minor: 0.4.354 -> 0.5.0 (patch reset), then the default bump gives 0.5.1" "$ok" "$out"

## 13d1. `--minor` on an unchanged framework checkout still steps the minor: the commit holds
## the version alone. A plain snapshot of an unchanged tree stays a no-op.
repo=$(make_repo c13d1-repo) || exit 1
out=$(
    exec 2>&1
    cd "$repo/work" || exit 1
    source "$LIB"
    mkdir @boilerplate
    echo 0.4.413 > @boilerplate/version
    ln -sf @boilerplate/version version
    echo tested > file.txt
    git add . && git -c user.name=harness -c user.email=harness@localhost commit -qm 0.4.413 || exit 1
    before=$(git rev-parse HEAD)
    git_commit || exit 1
    [[ "$(git rev-parse HEAD)" == "$before" ]] || { echo "a plain snapshot of an unchanged tree committed"; exit 1; }
    [[ "$(cat @boilerplate/version)" == 0.4.413 ]] || exit 1
    git_commit --minor || exit 1
    echo "after --minor on an unchanged tree: $(git log -1 --format=%s)"
    [[ "$(git log -1 --format=%s)" == 0.5.0 ]] || exit 1
    [[ "$(git rev-parse HEAD^)" == "$before" ]] || exit 1
    [[ "$(cat @boilerplate/version)" == 0.5.0 ]] || exit 1
    [[ "$(git show HEAD:@boilerplate/version)" == 0.5.0 ]] || exit 1
    [[ "$(git diff --name-only HEAD^ HEAD)" == "@boilerplate/version" ]] || { echo "the commit holds more than the version: $(git diff --name-only HEAD^ HEAD)"; exit 1; }
    [[ "$GIT_COMMIT_CREATED" == true ]] || exit 1
)
rc=$?
ok=0
[[ $rc -eq 0 ]] && ok=1
check "framework --minor on an unchanged tree: 0.4.413 -> 0.5.0 in a commit of the version alone; a plain snapshot stays a no-op" "$ok" "$out"

## 13d2. Changelog entries carry no version until a snapshot commits them: two entries
## from changelog-entry.sh get distinct paths, and git_commit moves each into
## <date>/<version>/ under the version it commits, the framework's own changelog in a
## framework checkout and the root changelog/ in an application. Versioned files
## (<version>.txt) are left as they are; the working tree ends as the commit has it.
repo=$(make_repo c13d2-repo) || exit 1
out=$(
    exec 2>&1
    cd "$repo/work" || exit 1
    source "$LIB"
    mkdir -p @boilerplate/documentation/changelog/2026-11-07
    echo 0.4.354 > @boilerplate/version
    ln -sf @boilerplate/version version
    echo legacy > @boilerplate/documentation/changelog/2026-11-07/0.4.354.txt
    first=$(bash "$ROOT/@boilerplate/tooling/changelog-entry.sh" --slug "First fix") || exit 1
    second=$(bash "$ROOT/@boilerplate/tooling/changelog-entry.sh") || exit 1
    echo "entries: $first $second"
    [[ "$first" != "$second" && "$first" == */@boilerplate/documentation/changelog/*-first-fix.txt ]] || exit 1
    echo one > "$first"
    echo two > "$second"
    git_commit || exit 1
    [[ "$(git log -1 --format=%s)" == 0.4.355 ]] || exit 1
    for entry in "$first" "$second"
    do
        relative="${entry#"$PWD"/}"
        stamped="$(dirname "$relative")/0.4.355/$(basename "$relative")"
        [[ -f "$stamped" && ! -e "$relative" ]] || exit 1
        git cat-file -e "HEAD:$stamped" || exit 1
    done
    [[ "$(git show HEAD:@boilerplate/documentation/changelog/2026-11-07/0.4.354.txt)" == legacy ]] || exit 1
    [[ -z "$(changelog_pending "$PWD/@boilerplate/documentation/changelog")" ]] || exit 1
    rm version
    echo 4 > version
    application=$(bash "$ROOT/@boilerplate/tooling/changelog-entry.sh") || exit 1
    [[ "$application" == "$PWD/changelog/"* ]] || exit 1
    echo app > "$application"
    git_commit || exit 1
    [[ "$(git log -1 --format=%s)" == 0.4.355:5 ]] || exit 1
    relative="${application#"$PWD"/}"
    git cat-file -e "HEAD:$(dirname "$relative")/0.4.355-5/$(basename "$relative")" || exit 1
)
rc=$?
ok=0
[[ $rc -eq 0 ]] && ok=1
check "changelog entries get distinct unversioned paths; git_commit stamps them under the version it commits" "$ok" "$out"

## 13d3. A migration module carries no version until a snapshot commits it: git_commit writes the version it
## commits into migration.version, in the commit and then in the working tree. A stamped module keeps its stamp,
## a module without migration.json (the runner) gets none; an application stamps its own collection with its
## composed version and leaves a framework collection alone.
repo=$(make_repo c13d3-repo) || exit 1
out=$(
    exec 2>&1
    cd "$repo/work" || exit 1
    source "$LIB"
    mkdir -p @migration-modules/2026-01-01-new @migration-modules/2025-01-01-old @migration-modules/migration-runner @boilerplate/tooling
    echo 0.4.354 > @boilerplate/version
    ln -sf @boilerplate/version version
    echo '{ "record": "database" }' > @migration-modules/2026-01-01-new/migration.json
    echo '{ "record": "database" }' > @migration-modules/2025-01-01-old/migration.json
    echo 0.4.100 > @migration-modules/2025-01-01-old/migration.version
    echo runner > @migration-modules/migration-runner/module.md
    echo @migration-modules > @boilerplate/tooling/framework-collections.txt
    [[ "$(migrations_pending "$PWD" false)" == "@migration-modules/2026-01-01-new" ]] || exit 1
    git_commit || exit 1
    [[ "$(git log -1 --format=%s)" == 0.4.355 ]] || exit 1
    [[ "$(git show HEAD:@migration-modules/2026-01-01-new/migration.version)" == 0.4.355 ]] || exit 1
    [[ "$(cat @migration-modules/2026-01-01-new/migration.version)" == 0.4.355 ]] || exit 1
    [[ "$(git show HEAD:@migration-modules/2025-01-01-old/migration.version)" == 0.4.100 ]] || exit 1
    [[ ! -e @migration-modules/migration-runner/migration.version ]] || exit 1
    [[ -z "$(migrations_pending "$PWD" false)" && -z "$(git status --porcelain)" ]] || exit 1
    rm version
    echo 4 > version
    mkdir -p App-migration-modules/2026-02-02-app @migration-modules/2026-03-03-framework
    echo '{ "record": "database" }' > App-migration-modules/2026-02-02-app/migration.json
    echo '{ "record": "database" }' > @migration-modules/2026-03-03-framework/migration.json
    git_commit || exit 1
    [[ "$(git log -1 --format=%s)" == 0.4.355:5 ]] || exit 1
    [[ "$(git show HEAD:App-migration-modules/2026-02-02-app/migration.version)" == 0.4.355:5 ]] || exit 1
    [[ "$(cat App-migration-modules/2026-02-02-app/migration.version)" == 0.4.355:5 ]] || exit 1
    [[ ! -e @migration-modules/2026-03-03-framework/migration.version ]] || exit 1
    git cat-file -e HEAD:@migration-modules/2026-03-03-framework/migration.version 2> /dev/null && exit 1
    exit 0
)
rc=$?
ok=0
[[ $rc -eq 0 ]] && ok=1
check "git_commit stamps an unstamped migration module with the version it commits; an application leaves framework collections alone" "$ok" "$out"

## 13e. An instance refuses `--minor` and changes nothing: not its version, not
## HEAD, not the working tree, and checkpoint.sh publishes nothing after the
## refusal. checkpoint.sh runs in a scratch tree whose `@boilerplate` links this
## framework, as in case 10; the refusal precedes every write. `--major` does
## not exist and is rejected as an unknown argument.
repo=$(make_repo c13e-repo) || exit 1
out=$(
    exec 2>&1
    cd "$repo/work" || exit 1
    source "$LIB"
    mkdir @boilerplate
    echo 0.4.354 > @boilerplate/version
    echo 3 > version
    git add . && git -c user.name=harness -c user.email=harness@localhost commit -qm "0.4.354:3" || exit 1
    echo pending > file.txt
    head=$(git rev-parse HEAD) state=$(git status --porcelain)
    git_commit --minor
    rc=$?
    [[ $rc -eq 2 ]] || { echo "git_commit --minor exit $rc"; exit 1; }
    [[ "$(cat version)" == 3 && "$(git rev-parse HEAD)" == "$head" && "$(git status --porcelain)" == "$state" ]] || exit 1
)
rc=$?
ok=0
[[ $rc -eq 0 ]] && grep -q "has no minor version of its own; it follows the framework (0.4.354)" <<< "$out" && ok=1
details="lib: exit $rc"$'\n'"$out"$'\n'
repo=$(make_repo c13e-entry) || exit 1
ln -sfn "$ROOT/@boilerplate" "$repo/work/@boilerplate"
(
    cd "$repo/work" || exit 1
    echo 4 > version
    echo ahead >> file.txt
    git add version file.txt && git -c user.name=harness -c user.email=harness@localhost commit -qm "unpublished" || exit 1
    echo pending > file.txt
) || exit 1
before=$(origin_head "$repo") head=$(local_head "$repo")
out=$(cd "$repo/work" && bash "$ROOT/@boilerplate/checkpoint.sh" --minor 2>&1)
rc=$?
details+="checkpoint.sh --minor: exit $rc, origin $before -> $(origin_head "$repo"), local $head -> $(local_head "$repo")"$'\n'"$out"$'\n'
[[ $rc -eq 1 && "$(origin_head "$repo")" == "$before" && "$(local_head "$repo")" == "$head" && "$(cat "$repo/work/version")" == 4 ]] \
    && grep -q "^--minor refused: this instance has no minor version of its own" <<< "$out" \
    && ! grep -q "git_push_if_needed" <<< "$out" || ok=0
out=$(cd "$repo/work" && bash "$ROOT/@boilerplate/checkpoint.sh" --major 2>&1)
rc=$?
details+="checkpoint.sh --major: exit $rc"$'\n'"$out"
[[ $rc -eq 1 && "$(local_head "$repo")" == "$head" ]] && grep -q "unknown argument '--major'" <<< "$out" || ok=0
check "instance --minor is refused, changes nothing and publishes nothing; --major does not exist" "$ok" "$details"

## 14–18. Audit 606: every failing deploy or install exit leaves a failure line
## naming its line, and hand-offs start in the project. deploy-release.sh runs
## against a scratch SOURCE whose ssh, rsync and (for 15) node are stubs
## first on PATH, so no host is reachable. It refuses any user but codepad, so
## those cases are skipped for anyone else.
deploy_fixture()
{
	local dir="$SCRATCH/$1"

	rm -rf "$dir"
	mkdir -p "$dir/source/runtime/temporary" "$dir/candidate" "$dir/bin"
	ln -s "$ROOT/@boilerplate" "$dir/source/@boilerplate"
	echo '{"fixture": true}' > "$dir/candidate/receipt.json"
	echo 'stage codepad@devstage.example.org /srv/devstage.example.org' > "$dir/source/deployments.txt"
	{
		echo '#!/bin/bash'
		echo "pwd -P >> \"$dir/ssh.log\""
		echo "exit 255"
	} > "$dir/bin/ssh"
	printf '#!/bin/bash\nexit 99\n' > "$dir/bin/rsync"
	chmod +x "$dir/bin/ssh" "$dir/bin/rsync"
	printf '%s\n' "$dir"
}

if [[ "$(id -un)" != codepad ]]
then
	for name in "deploy: a failure before the log exists names its line and command" \
		"deploy: an ssh 255 is logged with its line, and the hand-off runs in the source checkout" \
		"deploy: a held lock is refused with a failure line"
	do
		skip "$name" "deploy-release.sh runs only as codepad"
	done
else
	## 14. A failure before the release log exists (the fixture receipt is not
	##     a release image) is still reported with its line and command.
	dir=$(deploy_fixture c14)
	hash=$(sha256sum "$dir/candidate/receipt.json" | cut -d' ' -f1)
	out=$(
		exec 2>&1
		PATH="$dir/bin:$PATH"
		bash "$ROOT/@boilerplate/tooling/deploy-release.sh" "$dir/source" devstage --candidate "$dir/candidate" --receipt-sha256 "$hash"
	)
	rc=$?
	ok=0
	[[ $rc -ne 0 && ! -e "$dir/ssh.log" ]] \
		&& grep -qE "^Release failed at line [0-9]+: node .*release-image.mjs\" verify .*\(exit [0-9]+\)" <<< "$out" && ok=1
	check "deploy: a failure before the log exists names its line and command" "$ok" "exit $rc
$out"

	## 15. THE SSH-DENIED RUN. ssh exits 255 at the first call, the unit-mode
	##     preflight, and nothing follows it: the failure line carries the exit
	##     status in the output and in the release log, and ssh ran with the
	##     source checkout as its working directory although the deploy was
	##     started from an unreadable one.
	dir=$(deploy_fixture c15)
	printf '#!/bin/bash\nexit 0\n' > "$dir/bin/node"
	chmod +x "$dir/bin/node"
	hash=$(sha256sum "$dir/candidate/receipt.json" | cut -d' ' -f1)
	mkdir -p "$dir/unreadable"
	out=$(
		exec 2>&1
		cd "$dir/unreadable" || exit 1
		chmod 000 "$dir/unreadable"
		PATH="$dir/bin:$PATH"
		bash "$ROOT/@boilerplate/tooling/deploy-release.sh" "$dir/source" devstage --candidate "$dir/candidate" --receipt-sha256 "$hash"
	)
	rc=$?
	chmod 700 "$dir/unreadable"
	log=$(ls "$dir"/source/runtime/log/devstage-release-*.log 2> /dev/null | head -n 1)
	ok=0
	[[ $rc -eq 255 && -n "$log" ]] \
		&& grep -qE "^Release failed at line [0-9]+: \"\\\$\{SSH\[@\]\}\" .*\(exit 255\); inspect " <<< "$out" \
		&& grep -q "(exit 255)" "$log" \
		&& [[ $(wc -l < "$dir/ssh.log") -eq 1 ]] \
		&& [[ "$(sort -u "$dir/ssh.log")" = "$(cd "$dir/source" && pwd -P)" ]] && ok=1
	check "deploy: an ssh 255 is logged with its line, and the hand-off runs in the source checkout" "$ok" "exit $rc, log '$log', ssh cwd '$(cat "$dir/ssh.log" 2> /dev/null)'
$out"

	## 16. An explicit refusal (another deployment holds the lock) is reported
	##     through fail() with its line, not as a bare exit.
	dir=$(deploy_fixture c16)
	hash=$(sha256sum "$dir/candidate/receipt.json" | cut -d' ' -f1)
	out=$(
		## fd 8, not 9: the deploy reopens its own fd 9, and as the subshell's last
		## command it replaces the subshell, so a lock on 9 would be released.
		exec 2>&1 8> "$dir/source/runtime/temporary/devstage.lock"
		flock -n 8 || exit 1
		PATH="$dir/bin:$PATH"
		bash "$ROOT/@boilerplate/tooling/deploy-release.sh" "$dir/source" devstage --candidate "$dir/candidate" --receipt-sha256 "$hash"
	)
	rc=$?
	ok=0
	[[ $rc -eq 1 && ! -e "$dir/ssh.log" ]] \
		&& grep -qE "^Release failed at line [0-9]+: Another deployment owns the lock" <<< "$out" && ok=1
	check "deploy: a held lock is refused with a failure line" "$ok" "exit $rc
$out"
fi

## 17. The remote half reports its own failures the same way, and no deliberate
##     exit in the script bypasses fail()/remote_fail().
block=$(sed -n '/^# BEGIN remote failure reporting$/,/^# END remote failure reporting$/p' "$ROOT/@boilerplate/tooling/deploy-release.sh")
out=$(bash -c "set -Eeuo pipefail
$block
false" 2>&1)
rc=$?
# Only executable statements count: a comment that names an exit code (such as
# "ready.sh exit 3") is not a deliberate exit.
exits=$(grep -cE '^[^#]*\bexit [1-9]' "$ROOT/@boilerplate/tooling/deploy-release.sh")
ok=0
[[ -n "$block" && $rc -eq 1 && $exits -eq 2 ]] \
	&& grep -qE "^Remote deployment failed at remote script line [0-9]+: false \(exit 1\)$" <<< "$out" && ok=1
check "deploy: the remote script reports a failing command with its line" "$ok" "exit $rc, bare exits $exits
$out"

## 18. install.sh (root-only, so exercised by extraction as installer-failures
##     does): an unchecked failing command is logged with its line and command,
##     and the completion gate then refuses INSTALL COMPLETE with a non-zero
##     exit. Every refusal goes through install_failed, the unit start is
##     checked, and the project cd precedes the first hand-off.
installer="$ROOT/@boilerplate/install.sh"
block=$(sed -n '/^# BEGIN failure reporting$/,/^# END failure reporting$/p' "$installer")
gate=$(sed -n '/^# BEGIN completion gate$/,/^# END completion gate$/p' "$installer")
out=$(bash -c "$block
false
$gate" 2>&1)
rc=$?
cd_line=$(grep -n '^cd "\$workingDirectory" || install_failed' "$installer" | head -n 1 | cut -d: -f1)
handoff_line=$(grep -nE '^[^#]*runuser -(l|u) ' "$installer" | head -n 1 | cut -d: -f1)
ok=0
[[ -n "$block" && -n "$gate" && $rc -eq 1 ]] \
	&& grep -q "^INSTALL command failed at line [0-9]*: false (exit 1)$" <<< "$out" \
	&& grep -q "^INSTALL FAILED at line [0-9]*: 1 unchecked command(s) failed above" <<< "$out" \
	&& ! grep -q "INSTALL COMPLETE" <<< "$out" \
	&& ! grep -qE '\|\| *exit' "$installer" \
	&& grep -q 'systemctl start $service.service || install_failed' "$installer" \
	&& [[ -n "$cd_line" && -n "$handoff_line" && $cd_line -lt $handoff_line ]] && ok=1
check "install: a failed step is logged with its line and blocks INSTALL COMPLETE; cd precedes the hand-off" "$ok" "exit $rc, cd at $cd_line, first hand-off at $handoff_line
$out"

## 19–21. Package install scripts run only by review (audit 606): npm installs
##        with --ignore-scripts, each module's install-scripts.json reviews
##        every lock entry that has one, and only `run: true` entries are
##        rebuilt and then pass their reviewed `use` check. A use check proves
##        the installed native part works, not that the script ran.
out=$(node --input-type=module - "$ROOT" "$SCRATCH/c19" <<'NODE' 2>&1
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
const [root, scratch] = process.argv.slice(2);
const deps = await import(root + "/@boilerplate/tooling/dependencies.mjs");
const lock = { packages: {
    "": {},
    "node_modules/native": { version: "1.0.0", hasInstallScript: true },
    "node_modules/guard": { version: "2.0.0", hasInstallScript: true },
    "node_modules/a/node_modules/native": { version: "1.0.0", hasInstallScript: true },
    "node_modules/plain": { version: "3.0.0" },
} };
const reviewed = { "native@1.0.0": { run: true, reason: "builds its addon", use: "m.ping();" }, "guard@2.0.0": { run: false, reason: "a guard; produces nothing" } };
let plan = deps.installScriptPlan(lock, reviewed);
assert.deepEqual(plan.problems, []);
assert.deepEqual(plan.rebuild.map((e) => e.key), ["node_modules/native", "node_modules/a/node_modules/native"]);
plan = deps.installScriptPlan(lock, { "guard@2.0.0": reviewed["guard@2.0.0"] });
assert.match(plan.problems.join("\n"), /native@1\.0\.0 \(node_modules\/native\) is not reviewed/, "unreviewed");
plan = deps.installScriptPlan(lock, { ...reviewed, "native@0.9.0": { run: true, reason: "old" } });
assert.match(plan.problems.join("\n"), /reviews native@0\.9\.0, which the lock no longer has/, "stale / version mismatch");
plan = deps.installScriptPlan(lock, { ...reviewed, "guard@2.0.0": { run: false, reason: " " } });
assert.match(plan.problems.join("\n"), /guard@2\.0\.0 .* is not reviewed/, "a review needs a reason");
plan = deps.installScriptPlan(lock, { ...reviewed, "native@1.0.0": { run: true, reason: "builds its addon" } });
assert.match(plan.problems.join("\n"), /native@1\.0\.0 but names no `use` check/, "an approved script needs a use check");
// Every real module lock agrees with its review file.
const { backend, frontend } = deps.list(root);
const failing = [...backend, ...(frontend ? [frontend] : [])].map((t) => deps.consistency(root, t)).filter((r) => !r.ok);
assert.deepEqual(failing.map((r) => r.target + ": " + r.reason), []);
// The use checks: every approved entry's check passes in the installed tree.
for (const dir of ["@boilerplate-loaders/rpc", "@vue-modules/vite", "@login-modules/logins", "@ai-modules/chats"]) {
    const reviews = JSON.parse(fs.readFileSync(path.join(root, dir, "install-scripts.json"), "utf8"));
    for (const [id, review] of Object.entries(reviews)) {
        if (!review.run) continue;
        const name = id.slice(0, id.lastIndexOf("@"));
        if (!fs.existsSync(path.join(root, dir, "node_modules", name, "package.json"))) { console.log(id + " is not installed in " + dir + "; its use check was not exercised"); continue; }
        assert.equal(deps.reviewedUseProblem(path.join(root, dir), name, review.use), null, id);
    }
}
// ...and fails when the native part is absent. esbuild without its platform
// binary still imports (auditor finding 606/1-3); its use check does not.
fs.rmSync(scratch, { recursive: true, force: true });
const esbuild = path.join(root, "@vue-modules/vite/node_modules/esbuild");
if (fs.existsSync(esbuild)) {
    fs.cpSync(esbuild, path.join(scratch, "node_modules/esbuild"), { recursive: true });
    const use = JSON.parse(fs.readFileSync(path.join(root, "@vue-modules/vite/install-scripts.json"), "utf8"))["esbuild@0.25.9"].use;
    assert.equal(deps.rootImportProblem(scratch, "esbuild"), null, "importing esbuild does not touch the binary");
    assert.match(deps.reviewedUseProblem(scratch, "esbuild", use) || "", /@esbuild\/linux-x64" could not be found/);
} else {
    console.log("esbuild is not installed in this tree; the missing-binary case was not exercised");
}
const fake = path.join(scratch, "node_modules/fake-native");
fs.mkdirSync(fake, { recursive: true });
fs.writeFileSync(path.join(fake, "package.json"), JSON.stringify({ name: "fake-native", version: "1.0.0", main: "index.js" }));
fs.writeFileSync(path.join(fake, "index.js"), "module.exports = require('./build/addon.node');\n");
assert.notEqual(deps.reviewedUseProblem(scratch, "fake-native", "m.ping();"), null);
console.log("install-script review OK");
NODE
)
rc=$?
ok=0
[[ $rc -eq 0 ]] && grep -q "install-script review OK" <<< "$out" && ok=1
check "install scripts: every lock entry is reviewed, run:true entries are rebuilt, a missing native part fails the use check" "$ok" "$out"

## 20. The EOVERFLOW-safe ZeroTier token copy stays a stdin write by the
##     application user, never a cp of the root-owned secret.
zerotier="$ROOT/@network-modules/zerotier/dnf.sh"
ok=0
grep -q 'write-authtoken.sh" *\\$' "$zerotier" \
	&& grep -q '< /var/lib/zerotier-one/authtoken.secret' "$zerotier" \
	&& ! grep -qE '^[^#]*\bcp\b.*authtoken' "$zerotier" && ok=1
check "zerotier: the auth token is written through write-authtoken.sh, never cp" "$ok" "$(grep -n authtoken "$zerotier")"
## The vendor installer ends non-zero where ZeroTier is installed already: unguarded, a repeated installation
## of an instance (Flexpont's deploy runs install.sh every time) failed at this script.
ok=0
awk '/^if ! rpm -q zerotier-one/ { guarded = 1 } /install\.zerotier\.com \| bash/ { seen = 1; if (!guarded) bad = 1 } /^fi$/ { guarded = 0 } END { exit !(seen && !bad) }' "$zerotier" && ok=1
check "zerotier: the vendor installer runs only where zerotier-one is missing" "$ok" "$(grep -n 'install.zerotier.com' "$zerotier")"

## 21. Both installing verbs run npm ci with --ignore-scripts and rebuild only
##     the reviewed plan.
deps="$ROOT/@boilerplate/tooling/dependencies.mjs"
ci=$(grep -c 'npm(\["ci",' "$deps")
ci_ignoring=$(grep -c 'npm(\["ci", .*"--ignore-scripts"' "$deps")
ok=0
[[ $ci -eq 2 && $ci_ignoring -eq 2 ]] \
	&& [[ $(grep -c 'await runReviewedScripts(scripts, ' "$deps") -eq 2 ]] \
	&& [[ $(grep -c '^        if (unprepared) return { ok: false' "$deps") -eq 2 ]] \
	&& awk '/^export async function install\(/,/^}/' "$deps" | grep -A2 'if (unprepared) return' | grep -q 'writeStamp(cwd, lockFile, "install")' \
	&& grep -q 'npm(\["rebuild", ...plan.rebuild.map' "$deps" && ok=1
check "install scripts: npm ci never runs lifecycle scripts; only reviewed ones are rebuilt; a failed use check prevents the stamp" "$ok" "npm ci calls $ci, with --ignore-scripts $ci_ignoring"

## 22. A failed package install fails the release. A release runs new or changed
##     module dnf.sh scripts and trusts their exit status, so a script whose
##     failed dnf is followed by a succeeding command (ffmpeg -version of an older
##     binary) let the release continue to dependencies and start. With harmless
##     PATH doubles (dnf 42, rpm -q 44, rpm -E 40, ffmpeg 0) each script that masked the
##     failure exits non-zero, and deploy-release.sh's system-packages block,
##     extracted with its remote failure reporting, stops at remote_fail.
dir="$SCRATCH/c22"
rm -rf "$dir"
mkdir -p "$dir/bin" "$dir/release-bin"
printf '#!/bin/bash\nexit 42\n' > "$dir/bin/dnf"
printf '#!/bin/bash\n[[ $1 = -E ]] && { echo 40; exit 0; }\nexit 44\n' > "$dir/bin/rpm"
printf '#!/bin/bash\necho "ffmpeg version double"\n' > "$dir/bin/ffmpeg"
## The node double stands in for release-image.mjs system-packages; it sits apart so the module dnf.sh runs keep the real node.
printf '#!/bin/bash\nprintf "%%s\\n" "$PACKAGE_SCRIPTS"\n' > "$dir/release-bin/node"
chmod +x "$dir/bin/"* "$dir/release-bin/node"
details=''
ok=1
for script in @ai-modules/openai/dnf.sh @ai-modules/gemini/dnf.sh @installation-modules/nodejs/nvm-install.sh
do
	out=$(PATH="$dir/bin:$PATH" bash "$ROOT/$script" "$(id -un)" 2>&1 < /dev/null)
	rc=$?
	details+="$script exit $rc"$'\n'
	## The failing dnf (42) is the cause, not a probe.
	[[ $rc -eq 42 || $script = */nvm-install.sh && $rc -ne 0 ]] || ok=0
done
## nvm-install.sh also fails later without root; its package step must be the cause.
grep -q "dnf install tar failed" <<< "$out" || ok=0
report=$(sed -n '/^# BEGIN remote failure reporting$/,/^# END remote failure reporting$/p' "$ROOT/@boilerplate/tooling/deploy-release.sh")
packages=$(sed -n '/^# BEGIN system packages$/,/^# END system packages$/p' "$ROOT/@boilerplate/tooling/deploy-release.sh")
out=$(cd "$ROOT" && PATH="$dir/release-bin:$dir/bin:$PATH" PACKAGE_SCRIPTS=@ai-modules/openai/dnf.sh \
	project_dir="$ROOT" candidate="$dir" backup="$dir/backup" bash -c "set -Eeuo pipefail
$report
$packages
echo 'DEPENDENCIES REACHED'" 2>&1 < /dev/null)
rc=$?
details+="release block exit $rc"$'\n'"$out"
[[ -n "$packages" && $rc -eq 1 ]] \
	&& grep -qE "^Remote deployment failed at remote script line [0-9]+: System packages failed: @ai-modules/openai/dnf.sh" <<< "$out" \
	&& ! grep -q 'DEPENDENCIES REACHED' <<< "$out" || ok=0
check "packages: a failed dnf install fails its dnf.sh and stops the release before dependencies" "$ok" "$details"

## 23. install.sh takes the instance root from its own location, not $PWD: run
##     from the root it once computed /srv/srv. Copies in a scratch tree, a plain
##     root and an uplinked one (@boilerplate a symlink into it), report the same
##     project and workingDirectory from every invocation directory; a wrapper's
##     presets win; a root without @boilerplate/version is refused before the
##     root check. Unprivileged the run stops at the root check; as root a dnf
##     double (exit 42) stops it, so nothing past the defaults is reachable.
dir="$SCRATCH/c23"
rm -rf "$dir"
mkdir -p "$dir/bin" "$dir/srv/inst/@boilerplate" "$dir/srv/bare/@boilerplate" "$dir/srv/uplinked"
printf '#!/bin/bash\nexit 42\n' > "$dir/bin/dnf"
chmod +x "$dir/bin/dnf"
for tree in inst bare
do
	cp "$ROOT/@boilerplate/install.sh" "$ROOT/@boilerplate/project-root.sh" "$dir/srv/$tree/@boilerplate/"
done
echo "0.0.0-fixture" > "$dir/srv/inst/@boilerplate/version"
ln -s ../inst/@boilerplate "$dir/srv/uplinked/@boilerplate"
## <label> <expected project> <expected workingDirectory> <cwd> <command...>
install_defaults()
{
	local label="$1" project="$2" root="$3" cwd="$4"
	shift 4
	out=$(cd "$cwd" && PATH="$dir/bin:$PATH" "$@" 2>&1 < /dev/null)
	rc=$?
	details+="$label (cwd $cwd): exit $rc"$'\n'"$out"$'\n'
	[[ $rc -eq 1 ]] \
		&& grep -qx -- "- project: $project" <<< "$out" \
		&& grep -qx -- "- workingDirectory: $root" <<< "$out" \
		&& grep -qE "^INSTALL FAILED at line [0-9]+: (This script must be run as root|dnf install flock jq)$" <<< "$out" || ok=0
}
details=''
ok=1
for tree in inst uplinked
do
	install_defaults "$tree: bash install.sh" "$tree" "$dir/srv/$tree" "$dir/srv/$tree/@boilerplate" bash install.sh
	install_defaults "$tree: bash @boilerplate/install.sh" "$tree" "$dir/srv/$tree" "$dir/srv/$tree" bash @boilerplate/install.sh
	install_defaults "$tree: absolute path" "$tree" "$dir/srv/$tree" / bash "$dir/srv/$tree/@boilerplate/install.sh"
	install_defaults "$tree: relative from /srv" "$tree" "$dir/srv/$tree" "$dir/srv" bash "$tree/@boilerplate/install.sh"
done
install_defaults "wrapper presets" wrapped "$dir/srv/inst" / bash -c 'project=wrapped workingDirectory=$1; source "$1/@boilerplate/install.sh"' wrapper "$dir/srv/inst"
out=$(cd "$dir/srv/bare" && PATH="$dir/bin:$PATH" bash @boilerplate/install.sh 2>&1 < /dev/null)
rc=$?
details+="bare: exit $rc"$'\n'"$out"$'\n'
[[ $rc -eq 1 ]] \
	&& grep -qx "  missing marker: $dir/srv/bare/@boilerplate/version" <<< "$out" \
	&& grep -qE "^INSTALL FAILED at line [0-9]+: $dir/srv/bare is not a Boilerplate project root; nothing was changed$" <<< "$out" \
	&& ! grep -q "Check root privileges" <<< "$out" || ok=0
out=$(cd / && PATH="$dir/bin:$PATH" bash -c 'workingDirectory=$1; source "$2/@boilerplate/install.sh"' wrapper "$dir/srv" "$dir/srv/inst" 2>&1 < /dev/null)
rc=$?
details+="wrapper preset non-root: exit $rc"$'\n'"$out"
[[ $rc -eq 1 ]] && grep -qx "  missing marker: $dir/srv/@boilerplate/version" <<< "$out" \
	&& ! grep -q "Check root privileges" <<< "$out" || ok=0
check "install: the root comes from the script's location in every invocation form; presets win; a root without the marker is refused first" "$ok" "$details"

## 24. Host, root and mode of the deploy scripts, with every transport stubbed.
name="deploy: targets come from deployments.txt, the production steps from the unit's mode"
if [[ "$(id -un)" != codepad ]]
then
	skip "$name" "the deploy scripts run only as codepad"
else
	wait "$target_check_pid"
	rc=$?
	trap - EXIT
	out=$(cat "$SCRATCH/c24.log") || rc=1
	ok=0
	[[ $rc -eq 0 ]] && grep -qx "deployment target checks passed" <<< "$out" && ok=1
	check "$name" "$ok" "exit $rc
$out"
fi

echo ""
if [[ $failed -eq 0 ]]
then
	echo "operator-script-check OK"
	exit 0
fi
echo "operator-script-check FAILED"
exit 1
