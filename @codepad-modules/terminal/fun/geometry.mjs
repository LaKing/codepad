// @DOC The single terminal geometry predicate plus the multi-viewer negotiation rule — pure, no state
// Default export validates one (cols, rows) pair; `negotiate` reduces several viewers' reports to one shared size.

// Bounds. The LOWER bounds are the installed @xterm/addon-fit's own clamps
// (FitAddon.ts: MINIMUM_COLS = 2, MINIMUM_ROWS = 1). Every geometry that addon can
// legitimately propose for a VISIBLE pane must be accepted here, or a pane dragged
// down to a single row would be refused and left at a stale row count in both xterm
// and the PTY. The UPPER bound is a sanity ceiling — 1000 columns is ~8000 px at this
// font, past any display — so an absurd client value never reaches pty.resize.
//
// vue/Terminal.vue mirrors these four numbers by hand: it runs in the browser and
// cannot import a server-side module file. Change one, change the other — the same
// hand-mirroring contract fun/tabColors.mjs already has with vue/tabColors.mjs.
const MIN_COLS = 2;
const MAX_COLS = 1000;
const MIN_ROWS = 1;
const MAX_ROWS = 1000;

// True only for a pair that may be handed to pty.resize / pty.spawn. Integer-typed by
// Number.isInteger, which also rejects strings, NaN, Infinity, null and undefined —
// the whole class of values the old `!cols || !rows` check let through.
export default function validGeometry(cols, rows) {
    return (
        Number.isInteger(cols) &&
        Number.isInteger(rows) &&
        cols >= MIN_COLS &&
        cols <= MAX_COLS &&
        rows >= MIN_ROWS &&
        rows <= MAX_ROWS
    );
}

// The multi-viewer rule: the per-dimension MINIMUM of every viewer's reported capacity.
// Minimum is commutative, so the shared geometry is a function of the SET of reports and
// not of who reported last — two browsers converge on the same size whichever one resizes
// (the tmux convention). No viewer is ever asked to render more grid than it measured;
// the larger viewer letterboxes instead.
//
// `reports` is any iterable of { cols, rows }. Entries that do not validate are ignored
// rather than trusted, so this stays total even if a caller stores something odd.
// Returns null when nothing valid was reported — the caller then keeps the geometry it has.
export function negotiate(reports) {
    let cols = null;
    let rows = null;

    for (const report of reports || []) {
        if (!report || !validGeometry(report.cols, report.rows)) continue;
        cols = cols === null ? report.cols : Math.min(cols, report.cols);
        rows = rows === null ? report.rows : Math.min(rows, report.rows);
    }

    if (cols === null || rows === null) return null;
    return { cols, rows };
}
