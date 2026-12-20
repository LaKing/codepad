// @DOC Regression test for the session-level geometry ingress in store@servers/TerminalSessions.mjs —
// that spawn, attach and a viewer's report all cross ONE rejecting validation, that omitted geometry
// defaults on spawn and is inert on attach, that only an ATTACHED viewer negotiates, that multi-viewer
// negotiation is order-independent, that the negotiated `resized` broadcast reaches every viewer, and
// that a burst of reports from one viewer within RESIZE_SETTLE_MS is ONE pty.resize, to the last size.
//
// This is the half of the geometry fix that is reachable from the server; everything client-side is
// covered by the manual checklist in module.md, because the repository has no browser-driving gate.
//
// The store is imported as a FILE rather than through the loader registry: it is this module's own
// sibling (the same shape filetree/selftest@servers uses for ../fun/), it keeps the assertions on the
// exact code path the socket handler calls, and it introduces no module-context edge for the
// closed-namespace scanner to fold into the dependency graph.
//
// Safe on a live thread: the fixture workspace name is randomised, so it collides with no real
// session; the stub sockets are injected under those randomised ids and removed in the epilogue (the
// pattern socketio/selftest@servers/resolve-target-client-scope.mjs and channelio's selftests already
// use), and they carry no `data.workspace`, so no real broadcast can reach them; the PTY is `cat`,
// which sits on its stdin and does nothing; and both sessions are destroyed in the epilogue, which
// also removes their mirror files. It writes no documents, so the fixture-lifecycle helper does not
// apply.
import * as TerminalSessions from "../store@servers/TerminalSessions.mjs";

function assert(condition, message) {
    if (!condition) throw new Error("session-geometry: " + message);
}

// The geometries a client must never get through, in every shape the old `!cols || !rows` missed.
const REFUSED = [
    ["80", 24, "string cols"],
    [1.5, 24, "fractional cols"],
    [0, 24, "zero cols"],
    [80, 0, "zero rows"],
    [80, -1, "negative rows"],
    [99999, 24, "absurd cols"],
    [1, 24, "cols below the fit addon's clamp"],
    [NaN, 24, "NaN cols"],
    [80, undefined, "rows missing while cols is present"],
];

export default async function () {
    const workspace = "selftest-geometry-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
    const sessionId = workspace + ":term:1";
    const spawnId = workspace + ":term:2";
    const viewerA = workspace + "-viewer-a";
    const viewerB = workspace + "-viewer-b";
    const ghost = workspace + "-never-attached";

    // A report is negotiated once RESIZE_SETTLE_MS pass without another; its answer is that promise.
    const report = (sid, cols, rows) => TerminalSessions.reportGeometry(sessionId, sid, cols, rows);
    const settled = () => new Promise((r) => setTimeout(r, TerminalSessions.RESIZE_SETTLE_MS + 50));

    const geometryOf = (id = sessionId) => {
        const info = TerminalSessions.get(id);
        assert(info !== null, `the fixture session ${id} disappeared`);
        return { cols: info.cols, rows: info.rows };
    };

    // --- broadcast observation ------------------------------------------------------------------
    // applyNegotiated fans `resized` out through ß.io.sockets.sockets, so the only way to observe it
    // is to be in that map. A thread with no socket.io (the store is @servers, so this test also runs
    // where there is no io server at all) cannot observe it; the geometry assertions still run there,
    // and the codepad thread — the one that actually serves terminals — does observe it.
    const sockets = ß.io?.sockets?.sockets;
    const observable = !!sockets && typeof sockets.set === "function" && typeof sockets.delete === "function";
    const emitted = [];
    const stub = (sid) => ({ data: {}, on: () => {}, emit: (event, payload) => emitted.push({ sid, event, payload }) });
    // Every `resized` seen since the last call, oldest first.
    const resizes = () => emitted.filter((e) => e.event === "terminal:Terminal:resized");
    const since = () => { emitted.length = 0; };

    if (observable) {
        sockets.set(viewerA, stub(viewerA));
        sockets.set(viewerB, stub(viewerB));
    }

    try {
        // --- spawn: a present-but-invalid geometry is refused, and creates nothing ---------------
        for (const [cols, rows, why] of REFUSED) {
            const result = TerminalSessions.getOrCreate({ sessionId, shell: "cat", cols, rows, sid: viewerA });
            assert(!!result.error, `attach with ${why} was not refused`);
            assert(TerminalSessions.get(sessionId) === null, `attach with ${why} created a session anyway`);
        }

        // --- spawn: a VALID geometry sizes the new PTY ------------------------------------------
        // The permissive default below proves omission works; this proves the accepting half of the
        // same ingress — a measured active pane's first attach is what sizes the session it creates.
        const spawned = TerminalSessions.getOrCreate({ sessionId: spawnId, shell: "cat", cols: 123, rows: 41, sid: viewerA });
        assert(!spawned.error, "attach with a valid geometry failed: " + spawned.error);
        assert(spawned.cols === 123 && spawned.rows === 41, `a valid spawn geometry was not applied (${spawned.cols}x${spawned.rows})`);
        assert(geometryOf(spawnId).cols === 123, "the spawned session's record does not hold the spawn geometry");
        TerminalSessions.destroy(spawnId);

        // --- spawn: omitted geometry selects the documented default ------------------------------
        const created = TerminalSessions.getOrCreate({ sessionId, shell: "cat", sid: viewerA });
        assert(!created.error, "attach without geometry failed: " + created.error);
        assert(created.cols === 80 && created.rows === 24, `omitted geometry did not spawn 80x24 (${created.cols}x${created.rows})`);

        // --- attach onto a LIVE session: invalid refused, omitted inert --------------------------
        for (const [cols, rows, why] of REFUSED) {
            const result = TerminalSessions.getOrCreate({ sessionId, shell: "cat", cols, rows, sid: viewerB });
            assert(!!result.error, `attach onto a live session with ${why} was not refused`);
            const g = geometryOf();
            assert(g.cols === 80 && g.rows === 24, `a refused attach (${why}) changed the session geometry`);
        }

        const silent = TerminalSessions.getOrCreate({ sessionId, shell: "cat", sid: viewerB });
        assert(!silent.error, "attach without geometry onto a live session failed: " + silent.error);
        assert(silent.cols === 80 && silent.rows === 24, "attach without geometry moved the session geometry");

        // --- attach onto a LIVE session WITH a geometry is that viewer's first report -------------
        // viewerA is attached but has reported nothing, so viewerB's measurement is the whole report
        // set and becomes the session's size — and every viewer, including the one that just
        // attached, is told about it.
        since();
        const measuredAttach = TerminalSessions.getOrCreate({ sessionId, shell: "cat", cols: 100, rows: 30, sid: viewerB });
        assert(!measuredAttach.error, "a measured attach failed: " + measuredAttach.error);
        const afterMeasuredAttach = geometryOf();
        assert(afterMeasuredAttach.cols === 100 && afterMeasuredAttach.rows === 30, `a measured attach did not re-negotiate (${afterMeasuredAttach.cols}x${afterMeasuredAttach.rows})`);
        if (observable) {
            const seen = resizes();
            assert(seen.length === 2, `a measured attach broadcast to ${seen.length} viewers, expected both`);
            assert(seen.some((e) => e.sid === viewerB), "the attaching viewer was not told the negotiated size");
            assert(seen.every((e) => e.payload.cols === 100 && e.payload.rows === 30), "the broadcast carried a size other than the negotiated one");
        }

        // A viewer that leaves when nobody else is reporting leaves the geometry standing.
        TerminalSessions.detach(sessionId, viewerB);
        const afterLoneDetach = geometryOf();
        assert(afterLoneDetach.cols === 100 && afterLoneDetach.rows === 30, "detaching the only reporting viewer must not move the geometry");

        // --- a report from a sid that is not attached is refused and inert ------------------------
        // Workspace authorization is not attachment: without this, a socket that never attached — or,
        // reachable without malice, a client whose sid changed under a socket.io reconnect while it
        // still believed it was attached — could shrink a session it is not a viewer of, and would
        // never receive the `resized` broadcast that iterates `viewers`.
        since();
        const nonViewer = await report(ghost, 2, 1);
        assert(!!nonViewer.error, "a report from a never-attached sid was not refused");
        const afterGhost = geometryOf();
        assert(afterGhost.cols === 100 && afterGhost.rows === 30, `a non-viewer report resized the session (${afterGhost.cols}x${afterGhost.rows})`);
        if (observable) assert(resizes().length === 0, "a refused non-viewer report still broadcast");

        // --- reportGeometry: refusal leaves both the map and the PTY untouched -------------------
        for (const [cols, rows, why] of REFUSED) {
            const result = await report(viewerA, cols, rows);
            assert(!!result.error, `a report of ${why} was not refused`);
            const g = geometryOf();
            assert(g.cols === 100 && g.rows === 30, `a refused report (${why}) resized the session`);
        }
        const empty = await report(viewerA, undefined, undefined);
        assert(!!empty.error, "a report with no geometry at all was not refused");

        // --- a visible one-row pane is a legitimate geometry, not a collapsed one ----------------
        const oneRow = await report(viewerA, 100, 1);
        assert(!oneRow.error, "a one-row report was refused: " + oneRow.error);
        const afterOneRow = geometryOf();
        assert(afterOneRow.cols === 100 && afterOneRow.rows === 1, `a one-row report did not reach the pty (${afterOneRow.cols}x${afterOneRow.rows})`);

        // --- an unchanged negotiated size resizes nothing and announces nothing -------------------
        // The report is accepted, but negotiation yields exactly what the session already has, so
        // applyNegotiated must stop before pty.resize and before the fan-out. Re-reporting the same
        // measurement is the common case: it is what every observer fire produces when nothing moved.
        since();
        const idempotent = await report(viewerA, 100, 1);
        assert(!idempotent.error, "re-reporting the same size was refused: " + idempotent.error);
        assert(idempotent.cols === 100 && idempotent.rows === 1, "the answer to an unchanged report is still the session's size");
        if (observable) assert(resizes().length === 0, "an unchanged negotiated size still broadcast a resize");

        // --- multi-viewer: the per-dimension minimum, whoever reported last ----------------------
        TerminalSessions.getOrCreate({ sessionId, shell: "cat", sid: viewerB });

        report(viewerA, 90, 30);
        await report(viewerB, 200, 60);
        const forwards = geometryOf();
        assert(forwards.cols === 90 && forwards.rows === 30, `the minimum did not win (${forwards.cols}x${forwards.rows})`);

        // A report that only LOOSENS the constraint changes nothing and announces nothing either.
        since();
        await report(viewerB, 300, 90);
        assert(geometryOf().cols === 90, "a larger peer report moved the negotiated size");
        if (observable) assert(resizes().length === 0, "a report that did not change the minimum still broadcast");

        // The same two measurements, reported in the opposite order by the opposite viewers.
        report(viewerB, 90, 30);
        await report(viewerA, 200, 60);
        const backwards = geometryOf();
        assert(
            backwards.cols === forwards.cols && backwards.rows === forwards.rows,
            `the shared geometry depended on who reported last (${forwards.cols}x${forwards.rows} then ${backwards.cols}x${backwards.rows})`,
        );

        // --- a burst from one viewer within the settle window is ONE pty.resize ------------------
        // A splitter drag that pauses between frames: every pause used to be its own pty.resize, so
        // its own SIGWINCH redraw and its own reflow in every viewer. Now nothing moves until the
        // window has passed without a report, and then the PTY takes the LAST size, once. The
        // `resized` broadcast is emitted right after each successful pty.resize, so one broadcast per
        // attached viewer is one pty.resize. Reports shrink, grow and shrink again, below viewerA's
        // 200x60, so every one of them would have moved the PTY on its own.
        since();
        const burst = [[120, 40], [60, 30], [150, 50], [70, 35], [64, 28]];
        const answers = burst.map(([cols, rows]) => report(viewerB, cols, rows));
        const during = geometryOf();
        assert(during.cols === 90 && during.rows === 30, `a report inside the settle window resized at once (${during.cols}x${during.rows})`);
        if (observable) assert(resizes().length === 0, "a report inside the settle window broadcast at once");
        const settledAnswers = await Promise.all(answers);
        const afterBurst = geometryOf();
        assert(afterBurst.cols === 64 && afterBurst.rows === 28, `the burst did not settle on its last report (${afterBurst.cols}x${afterBurst.rows})`);
        assert(settledAnswers.every((a) => a.cols === 64 && a.rows === 28), "a report in the burst was answered with a size other than the settled one");
        if (observable) {
            const seen = resizes();
            assert(seen.length === 2, `${burst.length} reports within one window broadcast ${seen.length} resizes to 2 viewers, expected one each`);
            assert(seen.every((e) => e.payload.cols === 64 && e.payload.rows === 28), "the coalesced broadcast carried an intermediate size");
        }
        await settled();
        if (observable) assert(resizes().length === 2, "the settle window resized again after it had settled");

        // An immediate negotiation (here viewerA's measured re-attach) inside a pending window settles
        // it: viewerB's pending report is already in the map, so it is applied then, and the window's
        // own timer has no work left.
        const pending = report(viewerB, 90, 30);
        since();
        TerminalSessions.getOrCreate({ sessionId, shell: "cat", cols: 200, rows: 60, sid: viewerA });
        const pendingAnswer = await pending;
        assert(pendingAnswer.cols === 90 && pendingAnswer.rows === 30, "the settled window answered its report with the wrong size");
        await settled();
        const afterImmediate = geometryOf();
        assert(afterImmediate.cols === 90 && afterImmediate.rows === 30, `an immediate negotiation lost the pending report (${afterImmediate.cols}x${afterImmediate.rows})`);
        if (observable) assert(resizes().length === 2, `a pending window settled by an immediate negotiation broadcast ${resizes().length} resizes, expected one per viewer`);

        // --- a viewer that leaves stops constraining the size, and everyone left is told ---------
        // viewerB now holds the smaller 90x30, viewerA the larger 200x60.
        since();
        TerminalSessions.detach(sessionId, viewerB);
        const afterDetach = geometryOf();
        assert(afterDetach.cols === 200 && afterDetach.rows === 60, `detaching the smaller viewer did not re-negotiate (${afterDetach.cols}x${afterDetach.rows})`);
        if (observable) {
            const seen = resizes();
            assert(seen.length === 1 && seen[0].sid === viewerA, `detach re-negotiation reached ${seen.length} viewers, expected only the one still attached`);
            assert(seen[0].payload.cols === 200 && seen[0].payload.rows === 60, "the detach broadcast carried the wrong size");
        }

        // --- a viewer whose SOCKET drops re-negotiates the same way a detach does -----------------
        // disconnect() is the path a closed browser takes; it must not be the one that leaves a
        // departed viewer's measurement constraining everyone else.
        TerminalSessions.getOrCreate({ sessionId, shell: "cat", cols: 85, rows: 22, sid: viewerB });
        assert(geometryOf().cols === 85 && geometryOf().rows === 22, "the re-attaching smaller viewer did not take the size down");
        since();
        TerminalSessions.disconnect(viewerB);
        const afterDisconnectB = geometryOf();
        assert(afterDisconnectB.cols === 200 && afterDisconnectB.rows === 60, `a disconnect did not re-negotiate (${afterDisconnectB.cols}x${afterDisconnectB.rows})`);
        if (observable) {
            const seen = resizes();
            assert(seen.length === 1 && seen[0].sid === viewerA, `disconnect re-negotiation reached ${seen.length} viewers, expected only the one still attached`);
            assert(seen[0].payload.cols === 200 && seen[0].payload.rows === 60, "the disconnect broadcast carried the wrong size");
        }

        // --- the last viewer disconnecting leaves the geometry standing -------------------------
        since();
        TerminalSessions.disconnect(viewerA);
        const afterDisconnect = geometryOf();
        assert(afterDisconnect.cols === 200 && afterDisconnect.rows === 60, "an unattended session must keep its geometry");
        if (observable) assert(resizes().length === 0, "the last viewer leaving still broadcast a resize");
    } finally {
        TerminalSessions.destroy(sessionId);
        TerminalSessions.destroy(spawnId);
        if (observable) {
            sockets.delete(viewerA);
            sockets.delete(viewerB);
        }
    }

    assert(TerminalSessions.get(sessionId) === null, "the fixture session was not cleaned up");
    assert(TerminalSessions.get(spawnId) === null, "the spawn fixture session was not cleaned up");
    if (observable) {
        assert(!sockets.has(viewerA) && !sockets.has(viewerB), "the stub sockets were left in ß.io");
    }
}
