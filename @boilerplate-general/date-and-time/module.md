# date-and-time - Date/Time Utilities

Global `ß.*` functions for date/time formatting (`ß.date`, `ß.time`, `ß.now`, `ß.durationTime`) and hex-encoded UNIX timestamps (`ß.timestamp`, `ß.timestamp8Hex`, `ß.timestamp16Hex`, `ß.dateFromHex`).

## Contracts

- All formatters use the server's **local time**, not UTC.
- Hex timestamp scheme: `ß.timestamp8Hex()` is the UNIX time in seconds as 8 hex chars; `ß.timestamp16Hex()` appends 8 more hex chars taken from the nanoseconds field of `process.hrtime()` as a uniqueness suffix. `ß.dateFromHex()` parses only the first 8 chars, so it accepts both widths and always yields second precision.
- `ß.now(date)`, `ß.date(date)`, `ß.time(date)`, `ß.timestamp(date)` all accept an optional date argument and default to the current time.

## Pitfalls

- Separators differ: `ß.date()` uses dashes (`2026-06-10`) while `ß.now()` uses dots (`2026.06.10 00:14:13`) — `ß.now()` is **not** `ß.date() + " " + ß.time()`.
- Only `ß.now()` and `ß.timestamp()` coerce non-Date arguments via `new Date(...)`; passing a string or number to `ß.date()` / `ß.time()` throws.
- The lower 8 hex chars of `ß.timestamp16Hex()` come from `process.hrtime()` (arbitrary epoch): they make ids distinct but are not a wall-clock sub-second fraction, and values within the same second are not ordered.
- `ß.durationTime(ms)` returns `HH:MM:SS` only below one day; longer durations get `Nd ` / `Ny Nd ` prefixes (e.g. `1y 51d 22:46:40`), with years counted as 365 days.
