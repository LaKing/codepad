// @DOC `ß.selftestRoute()` — the ONE decision function every logging sink asks whether the line it is
// about to write was produced inside a registered selftest.
/* @DOC
## Selftest routing decision

`ß.selftestRoute()` returns `false` for an ordinary line, or `{ key, probe }` for a line produced
inside a selftest — `key` being the `"module/name"` of the running test.

Three properties, and all three are structural rather than conventional:

1. **The marker's authority is the server-side selftest frame and nothing else.** `ß.selftest.run`
   writes `logTest` onto the `ß.context` store around each test; `ß.context` carries it across
   nested context switches and privilege elevation, and the RPC envelope and the vmFunction pool
   carry it over the two internal hops. It is never read from a packet, a header, a socket field or
   any other caller-supplied input — the transport boundaries (`channelio`, `socket.io`, the Fox
   sockets) build their context stores from named fields, so nothing a client sends can reach it.
   A marker that decides which FILE a line lands in is authority, and authority never comes from
   the gated party (`@boilerplate-general/ambient-context/module.md` § System Context).

2. **It DECIDES; it never writes.** Every caller owns its own write. A sink that never calls this
   function therefore has no code path to the selftest sink at all: the default for an
   unclassified sink is OPERATIONAL, enforced by API shape rather than by call-graph inference.
   The worst case of a missed sink is noise in `project.log` — never silence.

3. **It is fail-soft.** Logging loads before `ß.context` exists (`thread.mjs` core-loads
   `@boilerplate/logging` before the `general` suffix), so the absence of the ambient context is an
   ordinary answer, not an error.

A `probe` route means the test asked for its line to go to the OPERATIONAL destination while
staying attributed (`ß.selftest.probe`) — that is how a test asserts on a real sink (log
persistence, socket delivery) instead of on the test sink.

The GLOBAL is deliberate: the closed set of sinks
(`@boilerplate-general/ambient-context/module.md`) spans two collections — `@boilerplate/logging`
and `@boilerplate-general/debug-logging` — and the repository has no cross-collection relative
import anywhere. A fail-soft global read is the framework's own answer to exactly this shape, and
`ß.confidential` is guarded the same way in the same files.
*/

// A rendered prefix is not a place to accept unbounded text. The value is server-authored today,
// but the cap makes that a property of this file rather than of every writer's discipline.
//
// It bounds the RENDERED KEY ONLY — never the classification. Returning `false` for a long key
// (as this file first did) declassified a perfectly valid test: `ß.selftest.register` puts
// `module + "/" + name` into the key with no length constraint, so a module or file name past the
// cap would have run as a test, answered `ß.selftest.active()` truthfully, and had every one of
// its lines written to the operational log as ordinary output — a hand-shaped hole in "attributable
// by construction", found by nothing until someone named a test file too long (F-11.codex.2).
// Over-long is a rendering problem; it is answered by rendering less, not by classifying less.
const MAX_KEY_LENGTH = 120;

export default function selftestRoute() {
    if (typeof ß.context !== "function") return false;
    const store = ß.context();
    if (store === null || store === undefined) return false;
    const key = store.logTest;
    if (typeof key !== "string" || key === "") return false;
    return {
        key: key.length > MAX_KEY_LENGTH ? key.slice(0, MAX_KEY_LENGTH - 1) + "…" : key,
        probe: store.logTestProbe === true,
    };
}
