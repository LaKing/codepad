# @DOC The ONE source of the named exit codes. BP_NO_RESTART_EXIT_CODES lists the application codes that mean "stopped on purpose, operator action required, do not restart"; sourced by the launcher (starter.sh) and parsed by core/exit-codes.mjs, which feeds the generated unit's RestartPreventExitStatus= and the master's application:stop allowlist, so the three cannot drift.
# shellcheck shell=bash disable=SC2034 # read by the sourcing launcher and parsed by exit-codes.mjs
# One NAME=number line per code; BP_NO_RESTART_EXIT_CODES lists them space-separated.
# Check a new number against every documented code (@boilerplate/documentation.md, "Exit codes").
BP_EXIT_DATABASE_BACKUP_FAILED=83
BP_NO_RESTART_EXIT_CODES="83"
# A task thread's own status, never an application one, so it stays out of the list above: the task already reported a failure verdict.
BP_EXIT_TASK_FAILED=84
