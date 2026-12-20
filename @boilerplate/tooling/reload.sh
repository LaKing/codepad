#!/bin/bash
## Scoped reload: restart only the threads that load the changed module paths, wait for them, report.
##
## Usage:
##   bash @boilerplate/tooling/reload.sh [--plan] [--scoped-only] [--with-tester] [--timeout S] [--task-timeout S] <path>...
##   bash @boilerplate/tooling/reload.sh --waves <thread,thread;thread> [--timeout S] [--task-timeout S]
##   <path> is <collection>/<module> or a file/directory inside one, relative to the project root.
##
##   --plan          print the plan and restart nothing
##   --scoped-only   when the plan is a FULL RESTART, print it and exit 3 without restarting anything
##   --with-tester   also re-run the tester (the full selftest sweep) when the change touches it
##   --waves W       restart exactly these waves, in this order, without planning: quick-deploy.sh has the plan
##                   already, ordered by the contracts the change touches (quick-plan.mjs)
##   --timeout S     per-wave readiness budget for service threads (default 300)
##   --task-timeout S  completion budget for a re-run task (default 900)
##
## Without --waves the plan comes from reload-plan.mjs over the RUNNING instance's thread registry. A change the master
## or every thread's core holds (@boilerplate/, threads.mjs, listeners.mjs, boilerplate.mjs, a path
## outside every collection, an undeclared directory) is a FULL RESTART, printed as such with its
## reasons. Rules, limits and evidence: @boilerplate/documentation/scoped-reload.md.
##
## Exit: 0 done (or nothing to do), 1 a restart/readiness failure or a refusal, 2 usage or not running,
##       3 the plan is a full restart under --scoped-only (nothing restarted). --scoped-only is for
##       stage-reload.sh (devpanel's modules tier), which runs its own full restart in that case.

cd "$(dirname "${BASH_SOURCE[0]}")/../.." || exit 2
source @boilerplate/tooling/verify-restart.sh || exit 2
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)/../runtime.sh" || exit 2
bp_runtime_paths "$PWD" || exit 2
NODE="${NODE_BIN:-node}"

PLAN_ONLY=0
SCOPED_ONLY=0
WITH_TESTER=()
TIMEOUT=300
TASK_TIMEOUT=900
WAVES=
PATHS=()
while [[ $# -gt 0 ]]
do
	case "$1" in
		--plan) PLAN_ONLY=1 ;;
		--scoped-only) SCOPED_ONLY=1 ;;
		--with-tester) WITH_TESTER=(--with-tester) ;;
		--waves) WAVES="${2:?reload: --waves needs a value}"; shift ;;
		--timeout) TIMEOUT="$2"; shift ;;
		--task-timeout) TASK_TIMEOUT="$2"; shift ;;
		-*) echo "reload: unknown option $1"; exit 2 ;;
		*) PATHS+=("$1") ;;
	esac
	shift
done
if [[ -n "$WAVES" ]]
then
	[[ ${#PATHS[@]} -eq 0 && $PLAN_ONLY -eq 0 && $SCOPED_ONLY -eq 0 && ${#WITH_TESTER[@]} -eq 0 ]] || { echo "reload: --waves takes no paths and no plan option"; exit 2; }
	[[ "$WAVES" =~ ^[A-Za-z0-9_-]+([,\;][A-Za-z0-9_-]+)*$ ]] || { echo "reload: --waves is not a list of threads: $WAVES"; exit 2; }
fi
[[ -n "$WAVES" || ${#PATHS[@]} -gt 0 ]] || { sed -n '4,15s/^## \{0,1\}//p' "${BASH_SOURCE[0]}"; exit 2; }

## Duplicated from verify.sh (starter, thread_ready, thread_responds, gave_up_threads); verify.sh is
## the gate every workflow depends on and is not sourced as a library. Keep the copies in step.
starter()
{
	local exe name
	for exe in runtime/processes/cli/*
	do
		[[ -x "$exe" && ! -d "$exe" ]] || continue
		name="$(basename "$exe")"
		[[ "$name" == ipc-* ]] && continue
		echo "${name%%.*}"
		return 0
	done
	return 1
}
thread_ready() { "runtime/processes/cli/$STARTER.$1" eval 'ß.READY' 2> /dev/null | grep -q true; }
thread_responds() { "runtime/processes/cli/$STARTER.$1" eval 'ß.THREAD' > /dev/null 2>&1; }
lifecycle_of() { awk -F'\t' -v t="$1" '$1 == t { print $2 }' runtime/processes/threads.list 2> /dev/null; }
gave_up() { cat "$RUN_LOG"/gave-up.*.list 2> /dev/null | awk -F'\t' -v t="$1" '$1 == t { found = 1 } END { exit !found }'; }
attempt_of() { readlink "$RUN_LOG/threads/$STARTER.$1/current" 2> /dev/null; }
pid_of() { sed -n 's/.*"pid":\([0-9]*\).*/\1/p' "$RUN_LOG/threads/$STARTER.$1/current/process.json" 2> /dev/null; }
current_run() { "$NODE" "$BP_RUNTIME_HELPER" current "$PWD" 2> /dev/null; }
elapsed() { local d=$((($(date +%s%N) - T0) / 100000000)); echo "$((d / 10)).$((d % 10))"; }
fail() { echo "RELOAD FAILED: $*"; exit 1; }

T0=$(date +%s%N)
STARTER="$(starter)" || { echo "reload: no thread CLI in runtime/processes/cli — is the application running?"; exit 2; }
HELPER=""
for t in worker $(awk -F'\t' '$2 != "task" && $2 != "manual" { print $1 }' runtime/processes/threads.list 2> /dev/null)
do
	if thread_responds "$t"
	then
		HELPER="$t"
		break
	fi
done
[[ -n "$HELPER" ]] || { echo "reload: no thread answers on its CLI socket — the application is not running (start it with ./restart.sh)"; exit 2; }
RUN_LOG="$(current_run)"
[[ -n "$RUN_LOG" ]] || { echo "reload: no current run"; exit 2; }
LOG="$RUN_LOG/project.log"

RUNNING=""
for t in $(awk -F'\t' '$2 == "task" { print $1 }' runtime/processes/threads.list 2> /dev/null)
do
	pid="$(pid_of "$t")"
	[[ -n "$pid" ]] && kill -0 "$pid" 2> /dev/null && RUNNING+="$t,"
done

## The plan text reload-plan.mjs would print, for the waves the caller ordered. Like the planner it refuses before the
## first restart: a thread this instance does not have, a manual thread, a thread named twice, a task that still runs.
waves_plan()
{
	local t seen="," refusal="" n=0 wave waves
	for t in ${WAVES//[,;]/ }
	do
		case "$(lifecycle_of "$t")" in
			"") refusal="$t is not a thread of this instance" ;;
			manual) refusal="$t is a manual thread" ;;
		esac
		[[ "$seen" != *",$t,"* ]] || refusal="$t is named twice"
		[[ ",$RUNNING" != *",$t,"* ]] || refusal="$t is still running"
		seen+="$t,"
		[[ -z "$refusal" ]] || { echo "action refused"; echo "reason $refusal"; return 0; }
	done
	echo "action scoped"
	IFS=';' read -r -a waves <<< "$WAVES"
	for wave in "${waves[@]}"
	do
		n=$((n + 1))
		echo "wave $n $wave"
		for t in ${wave//,/ }; do [[ "$(lifecycle_of "$t")" != "task" ]] || echo "task $t rerun"; done
	done
}

if [[ -n "$WAVES" ]]
then
	PLAN="$(waves_plan)"
else
	mkdir -p runtime/temporary
	REGISTRY="$(mktemp runtime/temporary/reload-registry-XXXXXX.json)" || exit 2
	trap 'rm -f "$REGISTRY"' EXIT
	"runtime/processes/cli/$STARTER.$HELPER" eval 'JSON.stringify({ dev: ß.DEV === true, threads: Object.fromEntries(ß.thread.list().map((t) => [t, ß.thread(t)])) })' 2> /dev/null | head -n 1 > "$REGISTRY"
	[[ "$(head -c 1 "$REGISTRY")" == "{" ]] || { echo "reload: could not read the thread registry from $HELPER"; exit 2; }
	PLAN="$("$NODE" @boilerplate/tooling/reload-plan.mjs --registry "$REGISTRY" --running "$RUNNING" "${WITH_TESTER[@]}" "${PATHS[@]}")" || exit 2
fi
echo "$PLAN"
ACTION="$(awk '$1 == "action" { print $2 }' <<< "$PLAN")"
[[ $PLAN_ONLY -eq 1 ]] && exit 0

case "$ACTION" in
	none)
		echo "reload: nothing to restart ($(elapsed) s)"
		exit 0
		;;
	refused)
		echo "RELOAD REFUSED — nothing was restarted"
		exit 1
		;;
	full)
		## Follows verify.sh's full mode: an acknowledged restart, then a FRESH run, which every later
		## check and the run guard below are bound to.
		echo "FULL RESTART — $(awk '$1 == "reason" { $1 = ""; print substr($0, 2) }' <<< "$PLAN" | paste -sd ';' -)"
		[[ $SCOPED_ONLY -eq 1 ]] && { echo "reload: --scoped-only, nothing was restarted"; exit 3; }
		previous_run="$RUN_LOG"
		restart_out="$(bash restart.sh 2>&1)"
		restart_code=$?
		bp_restart_acknowledged "$restart_code" "$restart_out" || { tail -n 15 <<< "$restart_out"; fail "restart.sh did not acknowledge (exit $restart_code)"; }
		for _ in $(seq 1 60)
		do
			RUN_LOG="$(current_run)"
			bp_fresh_run "$previous_run" "$RUN_LOG" && break
			sleep 1
		done
		bp_fresh_run "$previous_run" "$RUN_LOG" || fail "the restart did not create a fresh run"
		LOG="$RUN_LOG/project.log"
		for _ in $(seq 1 60)
		do
			STARTER="$(starter)"
			[[ -n "$STARTER" && -s runtime/processes/threads.list ]] && break
			[[ -n "$(cat "$RUN_LOG"/gave-up.*.list 2> /dev/null)" ]] && break
			sleep 1
		done
		[[ -z "$(cat "$RUN_LOG"/gave-up.*.list 2> /dev/null)" ]] || fail "the starter gave up on: $(cut -f1 "$RUN_LOG"/gave-up.*.list | paste -sd ' ' -)"
		ready_out="$(bash @boilerplate/tooling/ready.sh --wait 600 2>&1)" || { echo "$ready_out"; fail "the instance did not become ready"; }
		[[ "$(current_run)" == "$RUN_LOG" ]] || fail "the application run changed during the reload"
		echo "reload: full restart — every thread restarted in $(elapsed) s, run $(basename "$RUN_LOG")"
		exit 0
		;;
	scoped) ;;
	*) fail "unexpected plan action '$ACTION'" ;;
esac

log_offset=$(($(wc -l < "$LOG" 2> /dev/null || echo 0) + 1))
grep -q '^task .* rerun' <<< "$PLAN" && echo "note: re-running a task — one that exits before signalling ready stops the whole application, as at boot"

request_restart()
{
	local t="$1" h
	if thread_responds "$t"
	then
		"runtime/processes/cli/$STARTER.$t" restart > /dev/null && return 0
	fi
	for h in $(awk -F'\t' '$2 != "task" && $2 != "manual" { print $1 }' runtime/processes/threads.list)
	do
		if [[ "$h" != "$t" ]] && thread_responds "$h"
		then
			"runtime/processes/cli/$STARTER.$h" restart "$t" > /dev/null && return 0
		fi
	done
	return 1
}

## Service: a new attempt that reports ß.READY. Task: a new attempt whose process has exited with the
## master's "[task] completed" line in this run's log (child-process-ipc.mjs); the tester also leaves
## its selftest.report, whose verdict is printed.
wait_thread()
{
	local t="$1" before="$2" deadline="$3" now pid tail_log report failed
	while true
	do
		now="$(attempt_of "$t")"
		gave_up "$t" && { echo "  $t: the starter gave up on it"; return 1; }
		if [[ -n "$now" && "$now" != "$before" ]]
		then
			if [[ "$(lifecycle_of "$t")" != "task" ]]
			then
				thread_ready "$t" && return 0
			else
				pid="$(pid_of "$t")"
				if [[ -n "$pid" ]] && ! kill -0 "$pid" 2> /dev/null
				then
					tail_log="$(tail -n "+$log_offset" "$LOG" 2> /dev/null)"
					grep -qF "# $t [task] finished with failure" <<< "$tail_log" && { echo "  $t: finished with failure"; return 1; }
					grep -qE "# $t \[task\] crashed" <<< "$tail_log" && { echo "  $t: crashed"; return 1; }
					if grep -qF "# $t [task] completed" <<< "$tail_log"
					then
						report="$RUN_LOG/threads/$STARTER.$t/current/selftest.report"
						if [[ -f "$report" ]]
						then
							failed="$(grep -m1 '"failed"' "$report" | tr -dc '0-9')"
							echo "  $t: selftest report $(grep -m1 '"total"' "$report" | tr -dc '0-9') tests, ${failed:-?} failed"
							[[ "$failed" == "0" ]] || return 1
							## Cut off by the tester's own shutdown: no verdict (tester@dev include/runVerdict.mjs).
							if grep -q '"interrupted": {' "$report"
							then
								echo "  $t: selftest run interrupted by shutdown, no verdict"
								return 1
							fi
						fi
						return 0
					fi
				fi
			fi
		fi
		[[ $(date +%s) -lt $deadline ]] || { echo "  $t: not ready/complete in time"; return 1; }
		sleep 1
	done
}

RESTARTED=()
while read -r _ n list
do
	IFS=',' read -r -a wave <<< "$list"
	declare -A before=()
	budget=$TIMEOUT
	for t in "${wave[@]}"
	do
		[[ "$(lifecycle_of "$t")" == "task" ]] && budget=$TASK_TIMEOUT
		before[$t]="$(attempt_of "$t")"
		request_restart "$t" || fail "no thread could relay the restart of $t"
	done
	deadline=$(($(date +%s) + budget))
	for t in "${wave[@]}"
	do
		wait_thread "$t" "${before[$t]}" "$deadline" || fail "wave $n: $t"
		RESTARTED+=("$t ($(lifecycle_of "$t"))")
	done
	unset before
	echo "wave $n ready: $list ($(elapsed) s)"
done < <(grep '^wave ' <<< "$PLAN")

ready_out="$(bash @boilerplate/tooling/ready.sh --wait 60 2>&1)" || { echo "$ready_out"; fail "the instance is not ready after the reload"; }
[[ "$(current_run)" == "$RUN_LOG" ]] || fail "the application run changed during the reload"
echo "reload: restarted $(IFS=','; echo "${RESTARTED[*]}" | sed 's/,/, /g') in $(elapsed) s"
echo "selftests: runtime/processes/cli/$STARTER.<thread> selftest [filter]"
