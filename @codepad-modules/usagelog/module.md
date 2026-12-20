# usagelog - per-user/project activity tracking and reporting

Counts socket activity per user and project in memory, flushes the counts to monthly log files, and aggregates daily human-readable summaries.

## Contracts

- Any socket event on an authenticated, project-scoped socket increments an in-memory counter (`socket.usagelog` hook → `Usagelog.note`).
- The minute timer (`minute.trigger`) flushes counters greater than 1 to `userlog/projects/<project>/<user>/<YYYY-MM>`, one `<ISO-timestamp> <count>` line per flush, then clears the in-memory map. Project/user path segments are rejected if they contain separators or `..`, and the resolved path is confined under the `userlog` root.
- The day timer (`day.summary`) writes `userlog/<YYYY-MM-DD>.txt`. A "full hour" is any clock hour containing at least 3 minute-entries.

## Pitfalls

- `run@servers/summary.mjs` derives the month it reads from `new Date()` (now), NOT from its `date` parameter. At a month boundary the daily summary for the last day of a month is generated from the wrong month's logs, so those entries can be missed or misattributed.
