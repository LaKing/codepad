// @DOC Selftest: a ß.sid logging context is a bounded set of named fields with scalar string values
//
// THE DEFECT THIS PINS. `context()` in `ß.sid.mjs` ended in `...that`, and on a plain method call
// (`ß.sid(sid).notice(text)`) `that` IS the facade Proxy — its own keys include the live socket.io
// `Socket`, the translator and the two `module`/`channel` setter arrows. `Object.keys(context)` is
// the log line's prefix and the formatter renders every value, so ONE such call printed the whole
// Socket graph: on the 2026-08-24 dev boot, 4150 of 4718 lines came from ten of them, and the graph
// carries the client's `remoteAddress`. The same path runs against a real user's socket in
// production. The defect was the unbounded SHAPE, not the Socket.
//
// EVERYTHING HERE GOES THROUGH THE REAL FACADE. The projection is deliberately not imported and
// unit-tested in isolation: what must hold is that a line produced by `ß.sid(sid).<helper>()` is
// bounded, so every leg drives the real Proxy, the real `context()` and the real logger, and reads
// the result back through a `notice`-extender collector — the same observation point
// `notice-single-delivery.mjs` uses. Reintroducing the spread at either layer puts `socket` and the
// setter arrows straight into an asserted key set.
//
// `notice` (fd 1), not `error`: an unsuppressed red line fails verify.sh's log scan, and suppressing
// it with `ß.selftest.captureErrors` would skip the extenders (makeLogger.mjs) — which is the
// collector. `error` and `notice` build their context from the SAME `context(this)` call, so the
// projection under test is the one both use.
const TAG = "sid-log-context-bounded-selftest";
const ONE = "¤¤&en " + TAG + " english ¤¤&hu " + TAG + " magyar ¤¤";
// Written as a code point: a literal ESC in a source file is invisible to every reader of it.
const ESCAPE = String.fromCharCode(27);

// The facade's own fields, in prefix order. A caller may not contribute these: `user_id`,
// `user_name` and `sid` are base-only, so no receiver can relabel a line's user or forge its sid.
const BASE_KEYS = ["module", "channel", "user_id", "user_name", "sid"];

let sink = null;
let collectorInstalled = false;
function installCollector() {
    // Append-only registries: install ONCE per process, and stay a strict no-op while `sink` is
    // null (the tester thread re-runs the suite on every boot).
    if (collectorInstalled) return;
    collectorInstalled = true;
    const loggers = ß.getLoggers();
    for (const logger of ["notice", "error"]) {
        if (typeof loggers?.[logger]?.registerExtender !== "function") continue;
        loggers[logger].registerExtender(function collect(...args) {
            if (sink !== null) sink({ logger, keys: Object.keys(this || {}), context: this, args });
            return undefined; // a truthy return would be appended to the log line
        });
    }
}

export default async function () {
    const sockets = ß.io?.sockets?.sockets;
    if (!sockets || typeof sockets.set !== "function") return; // no real socket.io on this thread — skip
    installCollector();

    const failures = [];
    const records = [];
    const anonymousSid = TAG + "-anon-" + Math.random().toString(36).slice(2, 8);
    const userSid = TAG + "-user-" + Math.random().toString(36).slice(2, 8);
    sockets.set(anonymousSid, { data: { user_id: null, user_name: null, lang: "hu" }, emit: () => {} });
    sockets.set(userSid, { data: { user_id: "u-1", user_name: "Selftest User", lang: "hu" }, emit: () => {} });

    // Narrow patch: only OUR sids are intercepted, so live traffic on this thread keeps its real
    // broadcast operator for the duration.
    const hadOwnTo = Object.prototype.hasOwnProperty.call(ß.io, "to");
    const ownTo = ß.io.to;
    const realTo = ß.io.to.bind(ß.io);
    let delivered = 0;
    ß.io.to = (target) => ((target === anonymousSid || target === userSid)
        ? { emit: () => { delivered++; } }
        : realTo(target));

    // One call, one record, read back from the extender.
    const PLAIN = Symbol("plain method call — the receiver is the facade Proxy itself");
    const drive = (what, sid, receiver, expectedKeys) => {
        records.length = 0;
        delivered = 0;
        if (receiver === PLAIN) ß.sid(sid)?.notice(ONE);
        else ß.sid(sid)?.notice.call(receiver, ONE);
        const notices = records.filter((r) => r.logger === "notice");
        // The Proxy's `get` trap logs a red "can not be called." line for any key that is neither
        // own, nor a connector, nor stored — so reading a listed field blindly, instead of testing
        // own-property first, would emit one red line per absent field per log call.
        const reds = records.filter((r) => r.logger === "error" && r.args.join(" ").includes(sid));
        if (reds.length !== 0) failures.push(what + " must not make the ß.sid Proxy log a red line: " + JSON.stringify(reds.map((r) => r.args)));
        if (delivered !== 1) failures.push(what + " must still deliver exactly one browser event, got " + delivered);
        if (notices.length !== 1) return failures.push(what + " must produce exactly one notice, got " + notices.length);
        const record = notices[0];
        if (record.keys.join(",") !== expectedKeys.join(",")) {
            failures.push(what + " context keys must be exactly [" + expectedKeys.join(",") + "], got [" + record.keys.join(",") + "]");
        }
        for (const key of record.keys) {
            const value = record.context[key];
            if (typeof value !== "string") failures.push(what + " field '" + key + "' must be a string, got " + typeof value + " " + String(value && value.constructor && value.constructor.name));
        }
        // The rendered prefix, as makeLogger builds it. Nothing in it may be a graph, a function or
        // a forged line/colour.
        const prefix = record.keys.map((key) => key + ": " + record.context[key]).join(" ");
        for (const forbidden of ["\n", "\r", ESCAPE, "Socket", "[Function", "[Object"]) {
            if (prefix.includes(forbidden)) failures.push(what + " rendered " + JSON.stringify(forbidden) + " into the log prefix: " + JSON.stringify(prefix));
        }
        if (record.context.forwarded !== true) failures.push(what + " must keep forwarded=true on the context");
        if (record.keys.includes("forwarded")) failures.push(what + " made forwarded enumerable — the prefix is Object.keys(context)");
        return record;
    };

    sink = (record) => records.push(record);
    try {
        // ── (A) The plain method call: `that` IS the Proxy ──────────────────
        // Anonymous socket: null user fields are OMITTED rather than rendered as `user_id: null`.
        drive("a plain ß.sid(sid).notice() on an anonymous socket", anonymousSid, PLAIN, ["module", "channel", "sid"]);
        const user = drive("a plain ß.sid(sid).notice() on a logged-in socket", userSid, PLAIN, BASE_KEYS);
        if (user && user.context.sid !== userSid) failures.push("the base `sid` field must be the socket's own sid, got " + user.context.sid);
        if (user && user.context.user_name !== "Selftest User") failures.push("the base user_name must come from socket.data, got " + user.context.user_name);

        // ── (B) A hostile receiver, the shape channelio's error logger binds ─
        const graph = { name: "fake-socket", nested: { deep: { deeper: {} } }, listeners: [() => {}] };
        graph.self = graph;                       // a cycle, as a real Socket has
        graph.nested.up = graph;
        const hostile = {
            socket: graph,
            module: "m",
            channel: "c",
            tree: "t",
            identifier: "id",
            database: "db",
            handler: () => {},                    // a LISTED name holding a function — still omitted
            fn: () => {},
            deep: { a: { b: { c: {} } } },
            count: 7,                             // an UNLISTED name, even though it is a scalar
            hostile: { toString() { throw new Error("boundValue must never call toString"); } },
        };
        const bound = drive("a hostile receiver", userSid, hostile, [...BASE_KEYS, "identifier", "tree", "database"]);
        if (bound) {
            if (bound.context.module !== "m") failures.push("a listed string from the receiver must override the base, got " + bound.context.module);
            if (bound.context.tree !== "t") failures.push("a listed string from the receiver must reach the context, got " + bound.context.tree);
            if ("count" in bound.context) failures.push("an unlisted scalar must not reach the context");
        }

        // ── (C) The value rule, driven through the same seam ────────────────
        const long = "x".repeat(5000);
        const values = drive("scalar coercion and bounding", userSid, {
            tree: "a\nb",                          // a line break would forge a log line
            variable: ESCAPE + "[31mx",            // an SGR sequence would forge a red line
            handler: long,                         // over the 200 cap
            functionality: "",                     // an empty string is a value, and is KEPT
            build: 5n,
            document: 42,
            collection: true,
            identifier: null,                      // null is omitted, not rendered
            database: { toString() { throw new Error("boundValue must never call toString"); } },
        }, [...BASE_KEYS, "tree", "variable", "handler", "functionality", "build", "collection", "document"]);
        if (values) {
            const c = values.context;
            if (c.tree !== "a b") failures.push("a control character must become one space, got " + JSON.stringify(c.tree));
            if (c.variable !== " [31mx") failures.push("an escape must become one space, got " + JSON.stringify(c.variable));
            if (c.handler?.length !== 200 || !c.handler.endsWith("…")) failures.push("a long value must be capped at 200 with an ellipsis, got length " + c.handler?.length);
            if (c.functionality !== "") failures.push("an empty string must be kept, got " + JSON.stringify(c.functionality));
            if (c.build !== "5") failures.push("a bigint must be coerced, got " + JSON.stringify(c.build));
            if (c.document !== "42") failures.push("a number must be coerced, got " + JSON.stringify(c.document));
            if (c.collection !== "true") failures.push("a boolean must be coerced, got " + JSON.stringify(c.collection));
        }

        // ── (D) A receiver that is not an object contributes nothing ────────
        drive("an undefined receiver", userSid, undefined, BASE_KEYS);
        drive("a string receiver", userSid, "not an object", BASE_KEYS);
        drive("a function receiver", userSid, () => {}, BASE_KEYS);
    } finally {
        sink = null;
        if (hadOwnTo) ß.io.to = ownTo;
        else delete ß.io.to;   // it was the prototype's method — restore by removing the shadow
        sockets.delete(anonymousSid);
        sockets.delete(userSid);
    }

    if (failures.length) throw new Error("ß.sid log context bounding:\n - " + failures.join("\n - "));
}
