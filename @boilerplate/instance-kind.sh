#!/bin/bash
# @DOC The shell half of the instance-kind capture: BOILERPLATE_INSTANCE as declared by whatever STARTED this instance, held out of reach of .env

## An instance is a deployment unless whatever started it declares
## BOILERPLATE_INSTANCE=ephemeral (a throwaway test instance, such as a devpanel
## test drive). The declaration only lowers diagnostics that are expected on a
## clean instance (a missing provisioned secret: notice instead of error), so a
## deployment must never be able to acquire it from its own `.env`. Same shape
## and reason as @boilerplate/unit-mode.sh:
##
##     bp_capture_instance_kind      # BEFORE `. .env`
##     set -a; . .env; set +a
##     bp_restore_instance_kind      # AFTER
##
## The capture is a FUNCTION because `.env` is sourced with `set -a` and would
## overwrite any variable, BP_INSTANCE_KIND included. BP_INSTANCE_KIND is the
## transport into node; @boilerplate/core/instance-kind.mjs freezes it before
## any entry-file statement runs. Only the exact value `ephemeral` counts.

bp_capture_instance_kind()
{
	bp_captured_instance_kind()
	{
		printf '%s' ''
	}
	if [ "${BOILERPLATE_INSTANCE-}" = "ephemeral" ];
	then
		bp_captured_instance_kind()
		{
			printf '%s' 'ephemeral'
		}
	fi
}

bp_restore_instance_kind()
{
	if [ "$(bp_captured_instance_kind)" = "ephemeral" ];
	then
		export BP_INSTANCE_KIND="ephemeral"
		export BOILERPLATE_INSTANCE="ephemeral"
	else
		export BP_INSTANCE_KIND="deployment"
		unset BOILERPLATE_INSTANCE
	fi
}
