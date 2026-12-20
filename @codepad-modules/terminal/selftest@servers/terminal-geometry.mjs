// @DOC Regression test for fun/geometry.mjs — the accept/reject matrix of the single geometry predicate
// and the order-independence of multi-viewer negotiation. Pure: no PTY, no session, no I/O.
//
// The predicate is the whole of "no client-supplied geometry reaches pty.resize without validation",
// so its boundaries are asserted explicitly: the fit addon's own clamps (cols >= 2, rows >= 1) must
// PASS — a visible one-row pane is a legitimate size, not a collapsed one — while everything the old
// `!cols || !rows` check let through must FAIL.
import validGeometry, { negotiate } from "../fun/geometry.mjs";

function assert(condition, message) {
    if (!condition) throw new Error("terminal-geometry: " + message);
}

export default async function () {
    // --- accepted -------------------------------------------------------------------------------
    for (const [cols, rows, why] of [
        [80, 24, "the conventional default"],
        [2, 1, "the fit addon's own minimum clamps"],
        [100, 1, "a visible one-row pane"],
        [2, 500, "a very narrow pane"],
        [1000, 1000, "the upper bound"],
    ]) {
        assert(validGeometry(cols, rows) === true, `refused ${why} (${cols}x${rows})`);
    }

    // --- refused --------------------------------------------------------------------------------
    for (const [cols, rows, why] of [
        ["80", 24, "string cols"],
        [80, "24", "string rows"],
        [1.5, 24, "fractional cols"],
        [80, 24.5, "fractional rows"],
        [NaN, 24, "NaN cols — what a display:none parent proposes"],
        [80, NaN, "NaN rows"],
        [Infinity, 24, "infinite cols"],
        [80, Infinity, "infinite rows"],
        [0, 24, "zero cols"],
        [80, 0, "zero rows"],
        [-1, 24, "negative cols"],
        [80, -1, "negative rows"],
        [1, 24, "cols below the addon's clamp"],
        [99999, 24, "absurd cols"],
        [80, 99999, "absurd rows"],
        [1001, 24, "one past the cols ceiling"],
        [80, 1001, "one past the rows ceiling"],
        [null, null, "null"],
        [undefined, undefined, "undefined"],
        [80, undefined, "rows missing"],
        [true, true, "booleans"],
        [{}, [], "objects"],
    ]) {
        assert(validGeometry(cols, rows) === false, `accepted ${why} (${String(cols)}x${String(rows)})`);
    }

    // --- negotiation ----------------------------------------------------------------------------
    assert(negotiate([]) === null, "no reports must negotiate to null");
    assert(negotiate(undefined) === null, "a missing report set must negotiate to null");
    assert(negotiate([{ cols: 0, rows: 0 }]) === null, "only-invalid reports must negotiate to null");

    const single = negotiate([{ cols: 100, rows: 30 }]);
    assert(single.cols === 100 && single.rows === 30, "a single report is the result");

    const forwards = negotiate([{ cols: 120, rows: 40 }, { cols: 80, rows: 24 }]);
    const backwards = negotiate([{ cols: 80, rows: 24 }, { cols: 120, rows: 40 }]);
    assert(forwards.cols === 80 && forwards.rows === 24, "the minimum must win");
    assert(forwards.cols === backwards.cols && forwards.rows === backwards.rows, "negotiation must not depend on report order");

    // The dimensions are minimised independently: neither viewer is asked to render more grid than
    // it measured, in either direction.
    const mixed = negotiate([{ cols: 120, rows: 20 }, { cols: 80, rows: 40 }]);
    assert(mixed.cols === 80 && mixed.rows === 20, "each dimension is minimised on its own");

    // A stored value that does not validate is ignored rather than trusted — negotiation is the
    // last line before pty.resize, not a place to widen the predicate.
    const withGarbage = negotiate([{ cols: 0, rows: 0 }, { cols: 80, rows: 24 }, null]);
    assert(withGarbage.cols === 80 && withGarbage.rows === 24, "invalid reports must be ignored, not minimised over");
}
