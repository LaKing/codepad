#!/bin/bash
# @DOC The shell half of the unit-mode capture: the run mode declared by whatever STARTED this instance, held out of reach of .env

## Run mode is a property of the INSTANCE and its sole authority is whatever
## STARTED it — the systemd unit's Environment=NODE_ENV=, or the operator's
## shell. `.env` is the per-instance channel for everything ELSE (NODE_BIN,
## …); it must not be able to re-mode the unit, because
## then the same instance would run in one mode under systemd and another under
## ./restart.sh, silently.
##
## Every framework script that sources `.env` before node starts therefore
## brackets that source with these two calls:
##
##     bp_capture_unit_mode      # BEFORE `. .env`
##     set -a; . .env; set +a
##     bp_restore_unit_mode      # AFTER
##
## The capture is a FUNCTION, not a variable: `.env` is sourced with `set -a`,
## so any variable — NODE_ENV or the transport key BP_UNIT_MODE itself — would
## simply be overwritten by an assignment in that file. A plain assignment
## cannot reach a function.
##
## BP_UNIT_MODE is the transport into node; @boilerplate/core/unit-mode.mjs
## freezes it at its own module-evaluation time, which ESM guarantees happens
## before any entry-file statement — so an entry assigning process.env.NODE_ENV
## (every live entry does) cannot reach it either. Absent or unrecognised still
## resolves to development.

bp_capture_unit_mode()
{
	bp_captured_mode()
	{
		printf '%s' ''
	}
	if [ -n "${NODE_ENV-}" ];
	then
		eval "bp_captured_mode() { printf '%s' '${NODE_ENV//\'/}'; }"
	fi
}

bp_restore_unit_mode()
{
	local captured
	captured="$(bp_captured_mode)"
	if [ -n "$captured" ];
	then
		export BP_UNIT_MODE="$captured"
		export NODE_ENV="$captured"
	else
		unset BP_UNIT_MODE
		unset NODE_ENV
	fi
}
