// @DOC Creates session ID accessor with logging and emit helpers; every helper's log context is the
// bounded named-field projection in ./include/logContext.mjs
import { boundLogContext } from "./include/logContext.mjs";

export default async function () {
    const store = new Map();

    return function (sid) {
        const socket = ß.io.sockets.sockets.get(sid);

        // Disconnected sid: clean up the per-sid store entry and return
        // null. Returning `store.delete(sid)` (which yields a boolean —
        // true the first call, false thereafter) was a non-idempotent
        // truthy/falsy that callers couldn't safely test against:
        //   getSid = sids.filter((sid) => ß.sid(sid)).pop()
        //   const data = ß.sid(sid)?.data() || {};
        // The filter kept the stale sid on the first pass (delete
        // returned true), then the follow-up ß.sid(sid)?.data() saw
        // delete return false → false?.data is undefined → call →
        // "ß.sid(...)?.data is not a function". This crashed
        // GeminiLiveSession.onServerMessage's ensureUserStamp every
        // time the Live session rotated against a stale sid in its
        // sids[] array, took the Live session offline, and the fox
        // voice controller saw online:false on every subsequent
        // speechinput init → "tap mic, instantly flips back to idle"
        // loop. Returning null is consistently falsy across both
        // optional-chain and boolean-coercion call sites.
        if (!socket) {
            store.delete(sid);
            return null;
        }

        const user_id = socket.data.user_id || null;
        const user_name = socket.data.user_name || null;

        if (!store.has(sid)) store.set(sid, {});

        let getModule = () => ß.getCallerModule(new Error());
        let getChannel = () => ß.getCallerFilename(new Error());

        // Dynamic translator — always reads the current socket.data.lang so language switches take effect immediately
        const translate = (i) => ß.translate(socket.data.lang || ß.DEFAULT_LANG, i);
        Object.defineProperty(translate, "lang", { get: () => socket.data.lang || ß.DEFAULT_LANG });

        const $socket = { sid, socket, translate, user_id };

        const extend = (msg) => "[" + [getModule(), getChannel()].filter(ß.is).join(" ") + "] " + translate(msg);
        // The logging context of every helper below — and a CROSS-MODULE CONTRACT
        // with `log-notifications`: `forwarded` marks a log call whose text this
        // facade has ALREADY delivered to the browser, translated for that socket.
        // Without it the notification extender delivers it a second time from the
        // ambient sid, untranslated, and the user reads the resolved sentence
        // immediately followed by its own raw `¤¤&en … ¤¤&hu … ¤¤` source (the
        // deduplicator never matches, because the two texts differ).
        // NON-ENUMERABLE on purpose: `Object.keys(context)` is the log line's
        // prefix (`logging/include/makeLogger.mjs`), which stays byte-identical.
        //
        // BOUNDED. `that` is the caller's receiver, and on a plain method call
        // (`ß.sid(sid).notice(text)`) that receiver is the facade Proxy itself —
        // socket, translator and the two setter arrows included. It used to be
        // SPREAD in here, so the log line rendered the whole socket.io Socket
        // graph. `boundLogContext` copies a closed list of NAMES with scalar-only,
        // control-character-free, 200-capped VALUES; everything else is omitted.
        // `user_id`, `user_name` and `sid` are base fields only — no caller can
        // relabel a line's user or forge its sid. See ./include/logContext.mjs.
        //
        // `getModule()` is a STACK WALK (ß.getCallerModule) unless .module() has
        // been set, so the base is rebuilt per call, in this frame, as before.
        const context = (that = {}) => {
            const c = boundLogContext({ module: getModule(), channel: getChannel(), user_id, user_name, sid }, that);
            Object.defineProperty(c, "forwarded", { value: true, enumerable: false });
            return c;
        };

        // setup functions
        $socket.module = (set) => {
            getModule = () => set;
            return $socket;
        };

        $socket.channel = (set) => {
            getChannel = () => set;
            return $socket;
        };

        // logging functions
        $socket.log = function (log) {
            ß.log.call(context(this), log);
        };

        $socket.err = function (err) {
            ß.io.to(sid).emit("error", extend(err));
            return ß.error.call(context(this), err);
        };

        $socket.ntc = function (ntc) {
            ß.io.to(sid).emit("notice", extend(ntc));
            return ß.notice.call(context(this), ntc);
        };

        $socket.msg = function (msg) {
            ß.io.to(sid).emit("message", extend(msg));
            return ß.message.call(context(this), msg);
        };

        $socket.error = function (error) {
            ß.io.to(sid).emit("error", translate(error));
            return ß.error.call(context(this), error);
        };

        // The same browser event as `error`, a yellow log line: the user was told no, nothing
        // failed. A red line would become a devpanel fault report. Text only, as `error`;
        // channelio's handler API reduces a data-layer result to its text before it gets here.
        $socket.userRefusal = function (text) {
            const translated = translate(text);
            ß.io.to(sid).emit("error", translated);
            ß.notice.call(context(this), text);
            return new Error(translated);
        };

        $socket.notice = function (notice) {
            ß.io.to(sid).emit("notice", translate(notice));
            return ß.notice.call(context(this), notice);
        };

        $socket.message = function (message) {
            ß.io.to(sid).emit("message", translate(message));
            return ß.message.call(context(this), message);
        };

        $socket.invoke = async (fn = () => {}) => {
            try {
                return await fn();
            } catch (e) {
                đ(e);
            }
        };

        $socket.translate = translate;
        $socket.translator = translate;

        $socket.emit = (...args) => socket.emit(...args);
        $socket.data = () => socket.data;

        //$socket.store = () => store.get(sid);

        $socket.assign = (...o) => {
            Object.assign(store.get(sid), ...o);
        };

        return new Proxy($socket, {
            get($socket, f) {
                if (f in $socket) return $socket[f];
                // Guard the connectors map (issue #068): fox device sockets skip the
                // channelio sid hook, so socket.data.connectors is undefined for them —
                // an unguarded Object.keys would throw and defeat the graceful fallback below.
                if (socket.data.connectors && f in socket.data.connectors) return socket.data.connectors[f];
                if (f in store.get(sid)) return store.get(sid)[f];
                ß.error("ß.sid(" + sid + ")." + f + "() can not be called.");
            },
        });
    };
}
