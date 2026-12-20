// @DOC The wall-clock boundaries of the four timers: for each, the first top of a second, minute, hour or local day strictly after a moment.
//
// Mechanism: aligned-timer.mjs asks one of these for every tick it schedules, so a boundary is always derived
// from the calendar of the moment asked about, never from the previous boundary plus a fixed length.
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

export function nextSecond(ms) {
    return Math.floor(ms / SECOND) * SECOND + SECOND;
}

// Every zone's offset is a whole number of minutes, so the top of a wall-clock minute is a whole epoch minute.
export function nextMinute(ms) {
    return Math.floor(ms / MINUTE) * MINUTE + MINUTE;
}

// The top of a wall-clock hour is a whole epoch hour shifted by the zone's sub-hour offset: 0 in most zones,
// 30 or 45 minutes in a few. Epoch arithmetic, so the hour repeated or skipped by a clock change is counted
// as the hours that really pass.
export function nextHour(ms) {
    const shift = ((((-new Date(ms).getTimezoneOffset()) % 60) + 60) % 60) * MINUTE;
    return Math.floor((ms - shift) / HOUR) * HOUR + HOUR + shift;
}

// Local midnight of the next calendar day. Built from date fields, not by adding 24 hours: the day a clock
// changes is 23 or 25 hours long.
export function nextDay(ms) {
    const date = new Date(ms);
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime();
}
