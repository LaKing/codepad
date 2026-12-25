#!/bin/bash
# CODEPAD icon: mdi-heart-pulse
# CODEPAD popup: false
## Is it up? — a readiness report that restarts nothing and runs no tests.
##
## Usage:
##   bash @boilerplate/tooling/ready.sh              report once
##   bash @boilerplate/tooling/ready.sh --wait 300   poll until ready or the deadline
##
## Answering "the project does not start" used to cost a manual restart plus
## four probes, because the closest tool — verify.sh --no-restart — runs the
## entire selftest suite. This prints facts and nothing else:
##
##   - the configured threads and their lifecycle (runtime/processes/threads.list) — an absent
##     or unreadable registry is UNKNOWN, never a healthy empty set
##   - per non-task thread: ß.READY over its CLI socket
##   - mongod: the process PROVEN to hold <project>/runtime/processes/mongodb/mongod.sock
##   - red lines and crash markers in runtime/log/current/project.log since the last full boot
##   - the threads the starter gave up on in the current run (gave-up.<pid>.list)
##
## ALL facts print even when one of them fails: "which part is down" is the
## question this answers.
##
## Exit: 0 — every required thread READY and mongod proven
##       1 — running, but something is not ready
##       2 — not running at all
##       3 — the starter gave up on a required thread; --wait stops at once
##
## Red lines are REPORTED, not judged. This says whether the system is up;
## `bash @boilerplate/tooling/verify.sh` is the gate that fails on log errors.
##
## Deliberately SELF-CONTAINED. The starter detection, the required-thread
## selection and the log patterns are duplicated from verify.sh (:25-44, :16-23)
## rather than shared through a common file: verify.sh is the gate every
## workflow depends on to verify anything, and adding a readiness command is not
## a reason to edit it. Keep the copies in step when either changes.
##
## Worst case on a hung system is about READY_PROBE_TIMEOUT seconds (5 s) in
## total: every thread is probed at once, and the lines are collected in
## registry order. That is a failure path, and it still returns.

if [[ $(uname -s) == Darwin ]]
then
    source "$(cd -P "$(dirname "${BASH_SOURCE[0]}")" && pwd)/../platform/tooling.sh" || exit 1
fi

## The project root this reports on. READY_ROOT exists for the fixtures that
## exercise the not-running and stale-socket branches against a scratch tree.
ROOT="${READY_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}"
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)/../runtime.sh" || exit 1
bp_runtime_paths "$ROOT" current || exit 1
MONGO_ROOT="$ROOT/runtime/mongodb"
MONGO_SOCKET="$RUNTIME_PROCESSES/mongodb/mongod.sock"
MONGO_CONF="$MONGO_ROOT/mongod.conf"
PROBE_TIMEOUT="${READY_PROBE_TIMEOUT:-5}"
RESOLVE_CURRENT=""

## Two spellings of one directory. /srv/x-project is a symlink to /srv/x here,
## checkpoint.sh runs from one and ./restart.sh from the other, and mongod records the
## spelling it was STARTED with while this script records the spelling it was
## REACHED through. Comparing those as STRINGS denied a healthy instance on
## 2026-08-23 — 9 of 9 threads READY, the daemon holding its socket, and the
## report STALE SOCKET. So every path comparison below happens after `realpath
## -m` resolution on BOTH sides.
##
## `-m` and not `-e`: `-m` resolves lexically past anything it cannot reach and
## returns its input unchanged, rc 0 — an unreadable /proc entry, a symlink
## loop, a conf deleted or re-rendered after the daemon started. So
## canonicalisation never fails closed, never needs privilege, and never turns
## a comparison that succeeds today into a new refusal.
##
## What it covers is SYMLINKED aliases of the project root. Bind mounts and
## mount namespaces make two paths name one file with no symlink between them,
## and no path canonicalisation can see that; there the correlation refuses
## (STALE SOCKET / WRONG INSTANCE) rather than affirming, which is the safe
## direction. Display spelling is untouched: every line still prints the path as
## it was spelled.
canonical()
{
	local resolved
	resolved=$(realpath -m -- "$1" 2> /dev/null)
	[[ -n "$resolved" ]] || resolved="$1"
	printf '%s\n' "$resolved"
}

ESC=$(printf '\033')
RED_PATTERN="${ESC}\[(31|91)m"
CRASH_PATTERN="FATAL|SyntaxError| crashed |did not exit gracefully|giving up|IPC dropped|rpc fanout: target .* rejected"

starter()
{
	local exe name
	for exe in "$RUNTIME_PROCESSES"/cli/*
	do
		[[ -e "$exe" ]] || continue
		name="${exe##*/}"
		case "$name" in
			ipc-*) continue ;;
		esac
		echo "${name%%.*}"
		return 0
	done
	return 1
}

## runtime/processes/threads.list — <thread>\t<lifecycle>\t<deps>\t<port>, written by the
## master before wave 0 (starter.mjs). It is the ONLY answer to "which threads
## are configured", so an absent or unreadable registry is an UNKNOWN state, not
## an empty required set: iterating zero rows and returning success would report
## "threads ok" without having probed a single thread — the false confidence
## this command exists to prevent, one level up from the mongod fact.
##
## Threads whose lifecycle is not "task" must come up and stay up. Task threads
## (tester, doctag) exit when their work is done, so their absence is health —
## they are listed with their lifecycle and NOT probed.
thread_facts()
{
	local starter_name="$1"
	local registry="$RUNTIME_PROCESSES/threads.list"
	local ok=0 required=0 proved=0 t lifecycle deps port exe state index
	local -a names=() lifecycles=() probes=()

	if [[ ! -r "$registry" || ! -s "$registry" ]]
	then
		echo "threads:       UNKNOWN — $registry is missing, empty or unreadable"
		echo "               (the master writes it before starting wave 0; without it,"
		echo "                WHICH threads are configured cannot be answered at all)"
		return 1
	fi

	required=$(awk -F'\t' '$2 != "task" && $2 != "manual" { n++ } END { print n + 0 }' "$registry")
	echo "threads:       $(grep -c . "$registry") configured, $required required (task and manual threads are not probed)"

	## The registry is read whole first, so no background probe shares its stdin.
	while IFS=$'\t' read -r t lifecycle deps port
	do
		[[ -n "$t" ]] || continue
		names+=("$t")
		lifecycles+=("$lifecycle")
	done < "$registry"

	## While a required CLI is missing a waiting pass cannot succeed. Avoid
	## waking every service already up just to discard their answers.
	if [[ -n "${2:-}" ]]
	then
		for ((index = 0; index < ${#names[@]}; index++))
		do
			[[ "${lifecycles[index]}" == "task" || "${lifecycles[index]}" == "manual" ]] && continue
			[[ -x "$RUNTIME_PROCESSES/cli/$starter_name.${names[index]}" ]] && continue
			can_retry "$2" && return 4
			break
		done
	fi

	## Every probe starts before the first is collected, so a hung system costs
	## one READY_PROBE_TIMEOUT in total, not one per thread. Waiting on each probe
	## in registry order keeps the lines in that order.
	for ((index = 0; index < ${#names[@]}; index++))
	do
		probes[index]=""
		[[ "${lifecycles[index]}" == "task" || "${lifecycles[index]}" == "manual" ]] && continue
		exe="$RUNTIME_PROCESSES/cli/$starter_name.${names[index]}"
		[[ -x "$exe" ]] || continue
		timeout "$PROBE_TIMEOUT" "$exe" eval 'ß.READY' 2> /dev/null | grep -q true &
		probes[index]=$!
	done

	for ((index = 0; index < ${#names[@]}; index++))
	do
		t="${names[index]}"
		lifecycle="${lifecycles[index]}"
		if [[ "$lifecycle" == "task" || "$lifecycle" == "manual" ]]
		then
			printf '  %-12s %-10s %s\n' "$t" "$lifecycle" "not probed"
			continue
		fi
		if [[ -z "${probes[index]}" ]]
		then
			state="NO CLI SOCKET"
			ok=1
		elif wait "${probes[index]}"
		then
			state="READY"
			proved=$((proved + 1))
		else
			state="NOT READY"
			ok=1
		fi
		printf '  %-12s %-10s %s\n' "$t" "${lifecycle:-?}" "$state"
	done

	## Health is granted only after every required row was actually probed —
	## never by an iteration that found nothing to iterate over.
	echo "               $proved of $required required thread(s) proved READY"
	[[ $required -gt 0 && $proved -eq $required ]] || ok=1

	return $ok
}

## WHICH mongod holds the socket — not "a socket exists" and, separately, "a
## mongod is running". Those two facts pass independently on a host running a
## SECOND project's mongod, which is exactly the false confidence this command
## exists to prevent: the architecture is one mongod per project filesystem, and
## two instances have run here at once during a drill.
##
## The proof: the LISTENING row in /proc/net/unix gives the socket's inode, and
## that inode must appear in the fd table of the process started with THIS
## project's --config. Unprivileged, no external tool, two kinds of file read —
## the same instrument mongodb-two-instances.mjs already uses. When the
## correlation cannot be made, this says UNKNOWN; it never reports healthy on a
## correlation it did not make.
##
## Canonicalisation (see canonical() above) changes only how the listening row
## and the owning process are SELECTED. The correlation itself — the inode in
## the fd table — is untouched and remains the sole authority for "which process
## holds this socket"; nothing weaker (a running mongod, a name match, a pid
## file) is ever accepted in its place.
##
## Both lookups are two-stage: the configured spelling first, and only when that
## finds nothing does the canonical comparison run. On a host whose root is
## spelled one way — every healthy report — this costs exactly the forks it
## always did, which is none.

## The inode of the listening row that IS $MONGO_SOCKET, however the daemon
## spelled it when it bound. Empty output means no listening row resolves to it.
canonical_socket_inode()
{
	local expected index row_inode row_path
	local -a inodes=() paths=() resolved=()

	expected=$(canonical "$MONGO_SOCKET")

	## Every listening row with an ABSOLUTE path. That filter is load-bearing
	## twice: a relative row would resolve against OUR cwd rather than the
	## binder's, and an empty argument is the one input `realpath -mz` drops
	## from its output — which would misalign the batch below.
	while IFS=$'\t' read -r row_inode row_path
	do
		inodes+=("$row_inode")
		paths+=("$row_path")
	done < <(awk '$4 == "00010000" && $6 == "01" && $8 ~ /^\// { print $7 "\t" $8 }' /proc/net/unix 2> /dev/null)

	[[ ${#paths[@]} -gt 0 ]] || return 0

	## ONE fork for the whole table, NUL-terminated so no path character can
	## split a record. `-m` cannot fail on a non-empty absolute path, so the
	## output is one record per input in order — but the count is VERIFIED
	## rather than assumed, and a mismatch reports no match, which is a refusal
	## and never an OK.
	##
	## Deliberately no basename prefilter. A row whose leaf is a symlink to the
	## bound socket resolves to the same file, and the fixtures drive exactly
	## that shape; skipping rows on their raw leaf would discard them unread.
	mapfile -t -d '' resolved < <(realpath -mz -- "${paths[@]}" 2> /dev/null)
	[[ ${#resolved[@]} -eq ${#paths[@]} ]] || return 0

	for ((index = 0; index < ${#resolved[@]}; index++))
	do
		if [[ "${resolved[index]}" == "$expected" ]]
		then
			printf '%s\n' "${inodes[index]}"
			return 0
		fi
	done
	return 0
}

## Proof for a runtime owner who cannot read the daemon's fd table. Every
## mongod's argv IS readable, so when each running mongod was started with
## $MONGO_CONF and one of them answers a ping on $MONGO_SOCKET, no other process
## exists that could hold the socket. A daemon run with any other configuration
## leaves this unproven (UNKNOWN), as does a missing mongosh or a silent socket.
## Not getCmdLineOpts: it names the configuration but requires authentication.
##
## A stage host runs several instances side by side (the base instance and the
## dynamic ones, stage-instances.md), each with its own mongod. Another
## instance's daemon is set aside only on the same kind of evidence: its argv
## carries no bind option of its own and its configuration, readable here, binds
## exactly one socket path that is not $MONGO_SOCKET (bound_elsewhere). A daemon
## whose configuration cannot be read stays a reason for UNKNOWN.
bound_elsewhere()
{
	local conf="$1" bind
	[[ -r "$conf" ]] || return 1
	bind=$(sed -n "s/^[[:space:]]*bindIp:[[:space:]]*//p" "$conf" 2> /dev/null | tr -d "'\"")
	[[ "$bind" == /* && "$bind" != *$'\n'* && "$bind" != *,* ]] || return 1
	[[ "$(canonical "$bind")" != "$(canonical "$MONGO_SOCKET")" ]]
}

only_ours_answers()
{
	local expected index ours=0
	[[ ${#owner_confs[@]} -gt 0 ]] || return 1
	expected=$(canonical "$MONGO_CONF")
	for ((index = 0; index < ${#owner_confs[@]}; index++))
	do
		if [[ "$(canonical "${owner_confs[index]}")" == "$expected" ]]
		then
			ours=1
			continue
		fi
		[[ "${owner_binds[index]}" -eq 0 ]] && bound_elsewhere "${owner_confs[index]}" || return 1
	done
	[[ $ours -eq 1 ]] || return 1
	command -v mongosh > /dev/null 2>&1 || return 1
	timeout "$PROBE_TIMEOUT" mongosh --quiet "mongodb://${MONGO_SOCKET//\//%2F}" --eval 'print(db.adminCommand({ ping: 1 }).ok)' 2> /dev/null | grep -qx 1
}

## The two paths that were actually compared — printed on a refusal only, and
## only when the spelled path resolves to something else. Nothing new appears on
## a healthy report; on a refusal it is the difference between "a spelling I do
## not recognise" and "a genuinely different file".
conf_note()
{
	local resolved
	resolved=$(canonical "$MONGO_CONF")
	[[ "$resolved" != "$MONGO_CONF" ]] && printf ' (resolved: %s)' "$resolved"
	return 0
}

## A process in its exit: vanished, a zombie/dead entry, or a task already inside
## do_exit (PF_EXITING, 0x4 in the stat `flags` field). It holds no socket, so it
## must not count as "unreadable": a concurrent short-lived process with "mongod"
## in its argv (a test's credentials bootstrap, an operator's grep) was caught this
## way and turned NOT LISTENING and the no-match UNKNOWN into the unreadable-table
## UNKNOWN.
##
## Pitfall: the state alone misses most of that window. do_exit sets PF_EXITING,
## then releases the memory map, closes the files and only at the end turns the
## task into a zombie. From the memory release on, the kernel makes every
## per-process /proc entry except the world-readable directory owned by root
## (task_dump_owner with no mm), so the fd table is denied to its own user while
## the state still reads R, S or D. The flag is set before that and never cleared;
## a live daemon this user may not inspect does not carry it and stays unreadable.
## The fields are those after the LAST ") ", since the command name may contain
## one: state first, flags seventh.
exiting()
{
	local stat
	local -a field=()
	{ read -r stat < "/proc/$1/stat"; } 2> /dev/null || return 0
	read -r -a field <<< "${stat##*) }"
	[[ "${field[0]}" == [ZX] ]] && return 0
	[[ "${field[6]}" =~ ^[0-9]+$ ]] && ((field[6] & 4))
}

mongod_fact()
{
	local inode entry pid cmdline conf target readable index expected_conf
	local owner_pid="" holder_pid="" holder_conf="" unreadable=0
	local -a argv=() owner_pids=() owner_confs=() owner_binds=() targets=()
	local binds

	if [[ ! -e "$MONGO_SOCKET" ]]
	then
		echo "mongod:        NO SOCKET — $MONGO_SOCKET does not exist"
		return 1
	fi

    if [[ $(uname -s) == Darwin ]]
    then
        source "$ROOT/@installation-modules/mongodb/darwin.sh" || return 1
        mongodb_darwin_load && mongodb_darwin_proof "$ROOT" "$MONGO_SOCKET" "$PROBE_TIMEOUT" && return 0
        echo "mongod:        UNKNOWN — cannot prove the native project daemon on $MONGO_SOCKET"
        return 1
    fi

	inode=$(awk -v path="$MONGO_SOCKET" '$4 == "00010000" && $6 == "01" && $8 == path { print $7; exit }' /proc/net/unix 2> /dev/null)
	[[ -n "$inode" ]] || inode=$(canonical_socket_inode)
	if [[ -z "$inode" ]]
	then
		echo "mongod:        STALE SOCKET — $MONGO_SOCKET exists but nothing is listening on it"
		return 1
	fi

	for entry in /proc/[0-9]*
	do
		## Braces, not a bare redirection: a process that exits between the glob
		## and the read makes BASH report the failed redirection, and that
		## message is not on the reader's stderr. Unbraced, a readiness report on
		## a busy host prints "/proc/<pid>/cmdline: No such file or directory".
		##
		## mapfile over the NUL separators rather than `tr '\0' ' '`, because the
		## --config VALUE has to be read as one argv ELEMENT: a wrapper such as
		## `bash -c '… --config … …'` carries the whole command line in a single
		## element and must not be mistaken for the daemon.
		argv=()
		{ mapfile -t -d '' argv < "$entry/cmdline"; } 2> /dev/null || continue
		cmdline="${argv[*]}"
		[[ "$cmdline" == *mongod* ]] || continue
		pid="${entry#/proc/}"

		## `--config V` and `--config=V` — the two spellings long-option parsing
		## treats as one option; the generated launcher emits the first. The
		## short `-f` is deliberately NOT recognised: this change is about HOW
		## two paths are compared, not about WHICH daemons may own the socket,
		## and accepting a spelling nothing here emits would widen that set
		## silently. Last occurrence wins, as before.
		conf=""
		binds=0
		for ((index = 0; index < ${#argv[@]}; index++))
		do
			case "${argv[index]}" in
				--config) conf="${argv[index + 1]}" ;;
				--config=*) conf="${argv[index]#--config=}" ;;
				## A bind option on the command line overrides the configuration,
				## so that file no longer says where this daemon listens.
				--bind_ip*|--unixSocketPrefix*) binds=1 ;;
			esac
		done
		if [[ -n "$conf" ]]
		then
			## A relative --config was resolved against the DAEMON's cwd, not
			## ours. An unreadable /proc/<pid>/cwd leaves the spelling as it
			## stands and so cannot match — and that process's fd table is
			## unreadable too, which the existing UNKNOWN already covers.
			[[ "$conf" == /* ]] || conf="$entry/cwd/$conf"
			owner_pids+=("$pid")
			owner_confs+=("$conf")
			owner_binds+=("$binds")
			[[ "$conf" == "$MONGO_CONF" ]] && owner_pid="$pid"
		fi

		if [[ ! -r "$entry/fd" ]]
		then
			## A process that EXITED between the cmdline read and this test is
			## not an unreadable one, and conflating them made a refusal name the
			## wrong condition: any short-lived process carrying "mongod" in its
			## argv — `grep '^mongod:'` in an operator's own pipeline is enough —
			## turned NOT LISTENING and the no-match UNKNOWN into "a mongod's fd
			## table is unreadable". Observed while driving the outcome matrix.
			## A vanished /proc/<pid> is one end of that exit; a process that has
			## released its memory in do_exit is the other, and its fd directory is
			## already root-owned while the entry still exists (see exiting()).
			[[ -d "$entry" ]] && ! exiting "$pid" && unreadable=1
			continue
		fi
		## A daemon holding a capability its reader lacks (the service unit grants
		## mongod CAP_NET_BIND_SERVICE) fails the kernel's ptrace access check: its
		## fd directory lists for the same UID, but no entry can be read. Without
		## this count that was reported as NOT LISTENING.
		##
		## ONE fork for the whole table, not one readlink per fd: a mongod holds
		## hundreds. find prints an empty target for a link it cannot read, so the
		## table counts as readable exactly when at least one target resolved. A
		## table with no entries at all is a process in its exit, not a denied one:
		## a denied daemon still lists its entries.
		readable=""
		mapfile -t targets < <(find "$entry/fd" -mindepth 1 -maxdepth 1 -printf '%l\n' 2> /dev/null)
		for target in "${targets[@]}"
		do
			[[ -n "$target" ]] || continue
			readable=1
			[[ "$target" == "socket:[$inode]" ]] || continue
			holder_pid="$pid"
			holder_conf="$conf"
			break
		done
		[[ -n "$readable" || ${#targets[@]} -eq 0 || ! -d "$entry" ]] || exiting "$pid" || unreadable=1
	done

	## Only when no daemon spelled the configuration the way we did.
	if [[ -z "$owner_pid" && ${#owner_confs[@]} -gt 0 ]]
	then
		expected_conf=$(canonical "$MONGO_CONF")
		for ((index = 0; index < ${#owner_confs[@]}; index++))
		do
			[[ "$(canonical "${owner_confs[index]}")" == "$expected_conf" ]] && owner_pid="${owner_pids[index]}"
		done
	fi

	if [[ -n "$holder_pid" && "$holder_pid" == "$owner_pid" ]]
	then
		echo "mongod:        OK — pid $holder_pid holds $MONGO_SOCKET, started with $MONGO_CONF"
		return 0
	fi
	if [[ -n "$holder_pid" ]]
	then
		## Naming the holder's OWN --config is the answer to the operator's next
		## question, and the argv parse above already has it in hand.
		echo "mongod:        WRONG INSTANCE — $MONGO_SOCKET is held by pid $holder_pid, which was NOT started with $MONGO_CONF$(conf_note)${holder_conf:+; pid $holder_pid runs $holder_conf}"
		return 1
	fi
	if [[ $unreadable -eq 1 ]] && only_ours_answers
	then
		echo "mongod:        OK — pid $owner_pid, the only mongod that can hold it and started with $MONGO_CONF, answers on $MONGO_SOCKET (fd table unreadable as $(id -un))"
		return 0
	fi
	if [[ $unreadable -eq 1 ]]
	then
		echo "mongod:        UNKNOWN — a mongod's /proc fd table is unreadable as $(id -un); which process holds $MONGO_SOCKET cannot be proven"
		return 1
	fi
	if [[ -n "$owner_pid" ]]
	then
		echo "mongod:        NOT LISTENING — pid $owner_pid runs $MONGO_CONF$(conf_note) but does not hold $MONGO_SOCKET"
		return 1
	fi
	echo "mongod:        UNKNOWN — $MONGO_SOCKET has a listener (inode $inode) but no mongod process could be matched to it"
	return 1
}

## The log is bound to the selected full startup; per-thread restarts append
## within that run. Earlier full-start logs remain in their own directories.
log_fact()
{
	local lines reds crashes

	if [[ ! -f "$LOG" ]]
	then
		echo "log:           NO LOG — $LOG does not exist"
		return
	fi

	lines=$(wc -l < "$LOG")
	reds=$(grep -acE "$RED_PATTERN" "$LOG")
	crashes=$(grep -acE "$CRASH_PATTERN" "$LOG")
	echo "log:           $reds red line(s), $crashes crash marker(s) in $lines lines since the last full restart"
	echo "               ($LOG — reported, not judged; verify.sh is the gate)"

	if grep -qa '^STARTER ' "$LOG"
	then
		echo "boot marker:   $(grep -a '^STARTER ' "$LOG" | tail -1)"
	else
		echo "boot marker:   ABSENT — mid-start or an incomplete boot"
	fi
}

## <current run>/gave-up.<master pid>.list — <thread>\t<lifecycle>\t<reason>, one
## line per thread the starter gave up on (starter.mjs, "Give-up record"). Every
## record still in the current run belongs to the current boot, whether or not its
## master is alive: a deliberate stop withdraws it and a reused run is cleared by
## the launcher. Task entries are ignored, as tasks are not required. Duplicated
## in verify.sh (gave_up_threads).
##
## The run was resolved at the start of the pass, before the thread probes, and a
## restart can replace the boot meanwhile. So after reading, `current` is resolved
## again: a run that is no longer current yields no give-up, and the next pass
## (which resolves afresh) waits for the new boot. Reading first and checking
## second means every accepted line was in the current run when it was checked.
gave_up_fact()
{
	local file t lifecycle reason lines=""
	[[ -n "$BP_CURRENT_RUN" ]] || return 1
	for file in "$BP_CURRENT_RUN"/gave-up.*.list
	do
		[[ -f "$file" ]] || continue
		{
			while IFS=$'\t' read -r t lifecycle reason
			do
				[[ -n "$t" && "$lifecycle" != "task" && "$lifecycle" != "manual" ]] || continue
				lines+=$(printf 'gave up:       %s (%s) — %s' "$t" "$lifecycle" "$reason")$'\n'
			done < "$file"
		} 2> /dev/null
	done
	[[ -n "$lines" ]] || return 1
	[[ "$("${NODE_BIN:-node}" "$BP_RUNTIME_HELPER" current "$ROOT" 2> /dev/null)" == "$BP_CURRENT_RUN" ]] || return 1
	printf '%s' "$lines"
	return 0
}

## Status 4 is private to --wait. It discards this pass and promises a
## further pass, even if the deadline ticks over before the loop resumes.
## A give-up record is a reason to run the full report now. Only the
## current-run check after those probes can issue the actual verdict.
can_retry()
{
	[[ -n "${1:-}" && $(date +%s) -lt "$1" ]] || return 1
	! gave_up_fact > /dev/null
}

report()
{
	local starter_name threads_ok=0 mongo_ok=0

	## Resolved on every pass: under --wait after a start, the new run creates its
	## log directory after this script began, and a value taken once kept
	## reporting the predecessor's log and boot marker. The first pass uses the
	## run bp_runtime_paths resolved at the top, which saves one node start.
	[[ -n "$RESOLVE_CURRENT" ]] && BP_CURRENT_RUN="$(node "$BP_RUNTIME_HELPER" current "$ROOT" 2>/dev/null || true)"
	LOG="$BP_CURRENT_RUN/project.log"

	echo "project root:  $ROOT"

	starter_name="$(starter)"
	if [[ -z "$starter_name" ]]
	then
		can_retry "${1:-}" && return 4
		echo "status:        NOT RUNNING — no thread CLI executables in $RUNTIME_PROCESSES/cli"
		mongod_fact
		log_fact
		## An essential thread can fail before any thread created its CLI.
		if gave_up_fact
		then
			echo "verdict:       GAVE UP — the starter gave up on a required thread; waiting cannot make it ready"
			return 3
		fi
		echo "verdict:       NOT RUNNING (start it with: ./restart.sh)"
		return 2
	fi

	echo "starter:       $starter_name"
	thread_facts "$starter_name" "${1:-}" || threads_ok=$?
	[[ $threads_ok -eq 4 ]] && return 4
	## A final report always includes the socket proof and the boot log.
	## Only intermediate passes with unproved threads can omit them.
	[[ $threads_ok -ne 0 ]] && can_retry "${1:-}" && return 4
	mongod_fact || mongo_ok=1
	log_fact

	if [[ $threads_ok -eq 0 && $mongo_ok -eq 0 ]]
	then
		echo "verdict:       READY"
		return 0
	fi
	if gave_up_fact
	then
		echo "verdict:       GAVE UP — the starter gave up on a required thread; waiting cannot make it ready"
		return 3
	fi
	echo "verdict:       NOT READY ($([[ $threads_ok -eq 0 ]] && echo "threads proved" || echo "threads unproved"), $([[ $mongo_ok -eq 0 ]] && echo "mongod ok" || echo "mongod unproven"))"
	return 1
}

if [[ "${1:-}" == "--wait" ]]
then
	## A non-numeric budget evaluates to 0 in the arithmetic below, which turns
	## the wait into a single silent pass — the same "looks like it worked"
	## family this goal exists to remove.
	WAIT_SECONDS="${2:-300}"
	if [[ ! "$WAIT_SECONDS" =~ ^[0-9]+$ ]]
	then
		echo "--wait needs a number of seconds, got '$WAIT_SECONDS' — usage: bash @boilerplate/tooling/ready.sh [--wait <seconds>]" >&2
		exit 1
	fi

	deadline=$(($(date +%s) + WAIT_SECONDS))
	echo "## ready: waiting up to ${WAIT_SECONDS}s"
	while true
	do
		out="$(report "$deadline")"
		rc=$?
		## report runs in a subshell, so the flag is set here, after each pass.
		RESOLVE_CURRENT=1
		[[ $rc -eq 0 || $rc -eq 3 ]] && break
		if [[ $(date +%s) -ge $deadline ]]
		then
			[[ $rc -eq 4 ]] && continue
			break
		fi
		sleep 5
	done
	printf '%s\n' "$out"
	exit $rc
fi

if [[ -n "${1:-}" ]]
then
	echo "unknown option '$1' — usage: bash @boilerplate/tooling/ready.sh [--wait <seconds>]" >&2
	exit 1
fi

report
exit $?
