// @DOC Regression test for query-reply gating in store@servers/TerminalSessions.mjs — that with several
// viewers attached one terminal query is answered at pty.write exactly once, by whichever viewer answers
// first (also when another viewer types between the answers, or when a viewer answers and then leaves,
// including halfway through a chunk that carries several queries), that a silent oldest viewer (a
// throttled background tab) cannot leave a query unanswered, that focus reports pass from any viewer,
// and that user input (keys, bracketed pastes) from ANY viewer still reaches the PTY byte for byte.
//
// The client half — dropping replies produced while the scrollback is replayed, and tagging live ones
// as `reply` — lives in vue/Terminal.vue and is covered by the manual checklist in module.md.
//
// pty.write is observed by wrapping node-pty's spawn for the one synchronous call that creates the
// fixture session, and restoring it immediately, so no other session on a live thread is touched. The
// PTY is `cat`, the viewer ids are randomised and never enter ß.io, and the session is destroyed in
// the epilogue, which also removes its mirror file.
import pty from "node-pty";
import * as TerminalSessions from "../store@servers/TerminalSessions.mjs";

function assert(condition, message) {
    if (!condition) throw new Error("session-replies: " + message);
}

const CPR = "\x1b[1;1R";
const DA = "\x1b[?1;2c";
const PASTE = "\x1b[200~echo one\r\necho two\x1b[201~";

export default async function () {
    const workspace = "selftest-replies-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
    const sessionId = workspace + ":term:1";
    const viewerA = workspace + "-viewer-a";
    const viewerB = workspace + "-viewer-b";
    const viewerC = workspace + "-viewer-c";

    const written = [];
    const spawn = pty.spawn;
    pty.spawn = (...args) => {
        const proc = spawn.apply(pty, args);
        const write = proc.write.bind(proc);
        proc.write = (data) => {
            written.push(data);
            return write(data);
        };
        return proc;
    };
    let created;
    try {
        created = TerminalSessions.getOrCreate({ sessionId, shell: "cat", sid: viewerA });
    } finally {
        pty.spawn = spawn;
    }

    // Replies name the query they answer: the output chunk whose parsing produced them — the
    // `version` of its `data` broadcast, identical for every viewer — and their `index` among that
    // chunk's replies. Unless a test says otherwise, each query arrives alone in a fresh chunk.
    let chunk = 0;
    const reply = (sid, version, index = 0, data = CPR) => TerminalSessions.write(sessionId, data, sid, true, version, index);
    // Every viewer answers the same query, as every attached xterm does; returns what reached the PTY.
    const everyoneAnswers = (viewers) => {
        const version = ++chunk;
        written.length = 0;
        for (const sid of viewers) reply(sid, version);
        return [...written];
    };

    try {
        assert(!created.error, "the fixture session could not be created: " + created.error);
        TerminalSessions.attach(sessionId, viewerB);

        // --- AC2: two viewers, one query, one answer --------------------------------------------
        let seen = everyoneAnswers([viewerA, viewerB]);
        assert(seen.length === 1 && seen[0] === CPR, `two viewers produced ${seen.length} answers at pty.write, expected 1`);

        // Auditor sequence 1: A answers, B types, B answers the SAME query. Typing must not move
        // the answered-query record, or the second answer lands too.
        let version = ++chunk;
        written.length = 0;
        reply(viewerA, version);
        TerminalSessions.write(sessionId, "x", viewerB);
        reply(viewerB, version);
        assert(JSON.stringify(written) === JSON.stringify([CPR, "x"]), `A replies, B types, B replies wrote ${JSON.stringify(written)}, expected one answer and the keystroke`);
        seen = everyoneAnswers([viewerB, viewerA]);
        assert(seen.length === 1, `after viewer B typed, ${seen.length} answers reached the PTY`);

        // A reply from a socket that is not attached at all never reaches the PTY.
        written.length = 0;
        reply(workspace + "-ghost", ++chunk);
        assert(written.length === 0, "a reply from a non-viewer reached the PTY");

        // Auditor sequence 2: A answers, A disconnects, B answers the SAME query (its answer was in
        // flight). The handover must not admit a second answer to a chunk already answered.
        version = ++chunk;
        written.length = 0;
        reply(viewerA, version);
        TerminalSessions.disconnect(viewerA);
        reply(viewerB, version);
        assert(written.length === 1, `A replies, A disconnects, B replies wrote ${written.length} answers, expected 1`);

        // --- AC3: after a viewer left, a later query is answered exactly once ---------------------
        TerminalSessions.attach(sessionId, viewerA);
        seen = everyoneAnswers([viewerA, viewerB]);
        assert(seen.length === 1, `after a viewer disconnected, a later query got ${seen.length} answers, expected 1`);

        // The regression this rule exists for: the OLDEST viewer (B here) stays silent, as a throttled
        // background tab does, and only the newest one answers. The answer must land, or a TUI waiting
        // for its cursor position never draws.
        written.length = 0;
        reply(viewerA, ++chunk);
        assert(written.length === 1, "a query answered only by a newer viewer was dropped while the oldest viewer stayed silent");

        // Focus reports name no query and come from the viewer whose focus changed, any of them.
        for (const sid of [viewerB, viewerA]) {
            written.length = 0;
            TerminalSessions.write(sessionId, "\x1b[I", sid, true);
            assert(written.length === 1, `a focus report from ${sid} did not reach the PTY`);
        }

        // A query the leaving viewer never answered is still answered by another.
        version = ++chunk;
        TerminalSessions.attach(sessionId, viewerC);
        TerminalSessions.detach(sessionId, viewerB);
        written.length = 0;
        reply(viewerA, version);
        reply(viewerC, version);
        assert(written.length === 1, `a query the detached viewer never answered got ${written.length} answers, expected 1`);

        // Auditor sequence 3: ONE chunk carries two queries (CPR, then DA), so both replies share
        // its version. A answers the first and disconnects; C's answer to the first was in flight
        // and must be dropped, C's answer to the second must land.
        version = ++chunk;
        written.length = 0;
        reply(viewerA, version, 0, CPR);
        TerminalSessions.disconnect(viewerA);
        reply(viewerC, version, 0, CPR);
        reply(viewerC, version, 1, DA);
        assert(JSON.stringify(written) === JSON.stringify([CPR, DA]), `two queries in one chunk across a handover wrote ${JSON.stringify(written)}, expected one CPR and one DA`);
        TerminalSessions.attach(sessionId, viewerA);

        // --- AC4: user input from any viewer passes unchanged -----------------------------------
        for (const sid of [viewerA, viewerC, viewerA]) {
            for (const input of ["l", "\r", "\x1b[A", PASTE]) {
                written.length = 0;
                const result = TerminalSessions.write(sessionId, input, sid);
                assert(result.success === true && !result.ignored, `user input from ${sid} was refused`);
                assert(written.length === 1 && written[0] === input, `user input ${JSON.stringify(input)} from ${sid} did not reach the PTY unchanged`);
            }
        }
    } finally {
        TerminalSessions.destroy(sessionId);
    }

    assert(TerminalSessions.get(sessionId) === null, "the fixture session was not cleaned up");
}
