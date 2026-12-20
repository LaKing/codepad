// @DOC Selftest: every ß.sid logging helper reaches the browser ONCE, resolved to the socket's language
//
// What a user saw, verbatim, in the admin UI: the Hungarian sentence, then the
// FULL raw `¤¤&en … ¤¤&hu … ¤¤` source of the same sentence appended to it. Two
// deliveries, not one broken translation: `$socket.notice()` emits the string
// translated for the socket AND logs it with the RAW args, and the
// `log-notifications` extender forwards those raw args to the ambient sid. The
// 5-second deduplicator never matched, because the two texts differ.
//
// The seam is a two-module contract, pinned from both ends:
//   • here: `ß.sid`'s logging context carries a NON-ENUMERABLE `forwarded` flag,
//     and the extender stands down for it — one delivery, the translated one. The
//     flag is non-enumerable because `Object.keys(context)` is the log line's
//     prefix (`logging/include/makeLogger.mjs:54`), which must not change.
//   • in log-notifications' own `notice-direct-delivery`: a DIRECT `ß.notice(...)`
//     under an ambient sid — the path the facade does not cover — is delivered by
//     the extender, resolved for that socket's language. socketio does not depend
//     on log-notifications, so that leg lives in the module that owns the extender.
//
// ALL SEVEN browser-delivering helpers are driven (`notice` `message` `ntc` `msg`
// `error` `err` `userRefusal`), plus the `.call({…})` shape channelio's error logger
// (`@fastify-modules/channelio/include/errorLogger.mjs`) uses — an overridden
// receiver, PROJECTED (it used to be spread) into the same context builder. What
// that projection admits is pinned separately by `sid-log-context-bounded.mjs`. Coverage differs for the two RED helpers by necessity:
// `err`/`error` write to fd 2, so they are driven inside
// `ß.selftest.captureErrors` (an unsuppressed red line fails `verify.sh`'s log
// scan), and that context deliberately SKIPS the extenders — so their leg
// asserts the delivery, the resolution and the returned Error, while the
// extender-observed flag is asserted on the five helpers that can run without
// suppression. All seven build their log context from the ONE `context()` builder
// and all seven log through the three loggers `log-notifications` extends
// (`error`/`notice`/`message`: `err`→ß.error, `ntc` and `userRefusal`→ß.notice,
// `msg`→ß.message), so the seam under test is the same one in every leg.
const TAG = "notice-single-delivery-selftest";
const ONE = "¤¤&en " + TAG + " english ¤¤&hu " + TAG + " magyar ¤¤";
// The shape the document channel builds when it refuses a blocked draft: a
// marker string minted elsewhere, concatenated with another marker group.
const TWO = "¤¤&en " + TAG + " head-en ¤¤&hu " + TAG + " fej-hu ¤¤" + " ¤¤&en tail-en ¤¤&hu farok-hu ¤¤";
// The loggers behind the seven helpers. `label` is the browser event each one
// emits; `extended` marks the helpers whose text carries the "[module channel]"
// prefix (`extend()` in ß.sid.mjs) rather than a bare translation.
const HELPERS = [
    { helper: "userRefusal", logger: "notice", label: "error", extended: false, red: false },
    { helper: "notice", logger: "notice", label: "notice", extended: false, red: false },
    { helper: "message", logger: "message", label: "message", extended: false, red: false },
    { helper: "ntc", logger: "notice", label: "notice", extended: true, red: false },
    { helper: "msg", logger: "message", label: "message", extended: true, red: false },
    { helper: "error", logger: "error", label: "error", extended: false, red: true },
    { helper: "err", logger: "error", label: "error", extended: true, red: true },
];

let sink = null;
let collectorInstalled = false;
function installCollector() {
    // The extender registries are append-only, so the collector is installed ONCE
    // per process and is a strict no-op while `sink` is null (the tester thread
    // re-runs the suite on every boot).
    if (collectorInstalled) return;
    collectorInstalled = true;
    const loggers = ß.getLoggers();
    for (const logger of new Set(HELPERS.map((h) => h.logger))) {
        if (typeof loggers?.[logger]?.registerExtender !== "function") continue;
        loggers[logger].registerExtender(function collect(...args) {
            if (sink !== null) sink({ logger, keys: Object.keys(this || {}), forwarded: this?.forwarded, args });
            return undefined; // a truthy return would be appended to the log line
        });
    }
}

export const serial = "shadows ß.io.to for the thread while it runs; a concurrent test that also shadows or emits through it would capture, lose or restore the wrong function";

export default async function () {
    const sockets = ß.io?.sockets?.sockets;
    if (!sockets || typeof sockets.set !== "function") return; // no real socket.io on this thread — skip
    installCollector();

    const sid = TAG + "-" + Math.random().toString(36).slice(2, 8);
    sockets.set(sid, { data: { user_id: null, user_name: null, lang: "hu" }, emit: () => {} });

    const delivered = [];
    const contexts = [];
    sink = (record) => contexts.push(record);
    // Narrow patch: only OUR sid is intercepted, so live traffic on this thread
    // keeps its real broadcast operator for the duration.
    const hadOwnTo = Object.prototype.hasOwnProperty.call(ß.io, "to");
    const ownTo = ß.io.to;
    const realTo = ß.io.to.bind(ß.io);
    ß.io.to = (target) => (target === sid ? { emit: (label, txt) => delivered.push({ label, txt }) } : realTo(target));

    const failures = [];
    // One delivery, marker-free, in the socket's language — the user-visible
    // contract, identical for every helper.
    const assertDelivery = (what, { label, extended }) => {
        if (delivered.length !== 1) return failures.push(what + " must deliver exactly one browser event, got " + delivered.length + ": " + JSON.stringify(delivered));
        const { txt } = delivered[0];
        if (delivered[0].label !== label) failures.push(what + " must deliver on the '" + label + "' event, got " + delivered[0].label);
        if ((txt || "").includes("¤¤")) failures.push(what + " delivered markers to the browser: " + txt);
        if (!(txt || "").includes(TAG + " magyar")) failures.push(what + " must resolve for the socket's language, got " + txt);
        if (extended && !(txt || "").startsWith("[")) failures.push(what + " must keep its [module channel] prefix, got " + txt);
        if (!extended && txt !== TAG + " magyar") failures.push(what + " must deliver the bare resolved text, got " + txt);
    };
    try {
        // ── Every helper: one delivery, resolved ────────────────────────────
        for (const spec of HELPERS) {
            delivered.length = 0;
            contexts.length = 0;
            let returned;
            if (spec.red) {
                // fd 2 — captured, so no red line reaches project.log. The capture
                // context skips extenders by design (makeLogger.mjs:36-49), which
                // is why the flag assertion below covers the non-red helpers.
                await ß.selftest.captureErrors(async () => { returned = ß.sid(sid)?.[spec.helper](ONE); });
                if (!(returned instanceof Error)) failures.push("$socket." + spec.helper + " must keep returning an Error, got " + JSON.stringify(returned));
            } else {
                returned = ß.sid(sid)?.[spec.helper](ONE);
                if (spec.helper === "userRefusal" && !(returned instanceof Error)) failures.push("$socket.userRefusal must return an Error like $socket.error, got " + JSON.stringify(returned));
            }
            assertDelivery("$socket." + spec.helper, spec);
            if (spec.red) continue;
            const ctx = contexts[contexts.length - 1];
            if (!ctx) { failures.push("the " + spec.logger + " logger's extenders must still run for a $socket." + spec.helper + " call"); continue; }
            if (ctx.forwarded !== true) failures.push("$socket." + spec.helper + "'s logging context must carry forwarded=true, got " + JSON.stringify(ctx.forwarded));
            if (ctx.keys.includes("forwarded")) failures.push("forwarded must be NON-enumerable — the log-line prefix is Object.keys(context), got " + JSON.stringify(ctx.keys));
        }

        // ── The channelio wrapper shape: an overridden receiver ─────────────
        // The error logger calls `sidLog.error.call(context, msg)` with its own
        // bounded named context. The override goes THROUGH the context builder's
        // projection, so the flag must survive it — and stay non-enumerable next to
        // the keys the wrapper contributes.
        delivered.length = 0;
        contexts.length = 0;
        ß.sid(sid)?.notice.call({ module: "channelio", channel: "probe", identifier: "ChannelioInit" }, ONE);
        assertDelivery("a helper called with an overridden `this`", { label: "notice", extended: false });
        const wrapped = contexts[contexts.length - 1];
        if (wrapped?.forwarded !== true) failures.push("an overridden `this` dropped the forwarded flag: " + JSON.stringify(wrapped));
        if (wrapped && !wrapped.keys.includes("identifier")) failures.push("the overridden `this` did not reach the log context: " + JSON.stringify(wrapped?.keys));
        if (wrapped && wrapped.keys.includes("forwarded")) failures.push("forwarded became enumerable under an overridden `this`: " + JSON.stringify(wrapped.keys));
        delivered.length = 0;
        await ß.selftest.captureErrors(async () => { ß.sid(sid)?.error.call({ module: "channelio", channel: "probe", identifier: "ChannelioInit" }, ß.translate("hu", ONE)); });
        assertDelivery("channelio's error logger", { label: "error", extended: false });

        // ── Two marker groups in one string still resolve completely ────────
        delivered.length = 0;
        ß.sid(sid)?.notice(TWO);
        if (delivered.length !== 1 || (delivered[0]?.txt || "").includes("¤¤")) failures.push("a concatenated two-group string must resolve marker-free in one delivery, got " + JSON.stringify(delivered));
        if (delivered[0]?.txt !== TAG + " fej-hu farok-hu") failures.push("both groups must resolve to the socket's language, got " + delivered[0]?.txt);
    } finally {
        sink = null;
        if (hadOwnTo) ß.io.to = ownTo;
        else delete ß.io.to;   // it was the prototype's method — restore by removing the shadow
        sockets.delete(sid);
    }

    if (failures.length) throw new Error("notice single delivery:\n - " + failures.join("\n - "));
}
