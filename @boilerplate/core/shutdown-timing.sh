# @DOC The ONE source of the shutdown timing constants, read by the launcher
# (sourced) and by @boilerplate/core/shutdown.mjs (parsed). Milliseconds for the
# processes, seconds for the launcher. The thread drain budget stays under the
# master's SIGKILL floor; the launcher waits for the master's floor plus a grace
# before it terminates what is left and only then stops MongoDB.
# The service unit's TimeoutStopSec is derived from these (shutdown.mjs
# stopTimeoutS): the launcher's worst case, MongoDB's stop budget, the log drain
# and a margin. The unit runs with KillMode=mixed, so systemd's final SIGKILL
# reaches the remaining processes only after the launcher exits or that timeout.
# BP_SHUTDOWN_CLOSE_RESERVE_MS is the close phase's guaranteed share of the thread
# budget: admission and drain end that much before the deadline, whatever they do.
BP_SHUTDOWN_BUDGET_MS=4000
BP_SHUTDOWN_CLOSE_RESERVE_MS=1000
BP_SHUTDOWN_FORCE_GRACE_MS=250
BP_MASTER_KILL_MS=5000
BP_LAUNCHER_WAIT_S=8
BP_LAUNCHER_CHILD_GRACE_S=3
BP_LAUNCHER_CONFIRM_S=2
BP_MONGODB_STOP_S=60
BP_LOG_DRAIN_S=5
BP_STOP_MARGIN_S=10
