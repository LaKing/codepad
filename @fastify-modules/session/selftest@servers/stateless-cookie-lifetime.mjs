// @DOC Pins the three settings that regressed on the non-Mongo session backend:
// the one-day maxAge in MILLISECONDS, saveUninitialized:false, and a cookiePolicy-driven sameSite.
import { SESSION_TTL_MS, sessionOptions } from "../hooks@servers/fastify.file-storage-session.mjs";

export default async function () {
    const oneDayMs = 24 * 60 * 60 * 1000;
    if (SESSION_TTL_MS !== oneDayMs)
        throw new Error(`stateless session lifetime is ${SESSION_TTL_MS} ms, expected one day (${oneDayMs} ms)`);

    const secret = "x".repeat(32);

    // @fastify/session's default store is an unbounded in-process Map with no TTL, so an
    // anonymous never-modified session must not be persisted: saveUninitialized:true made every
    // cookieless request leak an entry for the life of the thread.
    const base = sessionOptions({ secret, cookiePolicy: {} });
    if (base.saveUninitialized !== false)
        throw new Error("saveUninitialized must be false — the default store never evicts");
    if (base.cookie.maxAge !== oneDayMs)
        throw new Error(`cookie.maxAge is ${base.cookie.maxAge}, expected ${oneDayMs} ms`);
    if (base.cookie.secure !== true || base.cookie.httpOnly !== true)
        throw new Error("session cookie must stay Secure + HttpOnly");

    // sameSite must track cookiePolicy, because fastify.csrf-protection arms double-submit off
    // the same value: a hook that hardcodes "none" against a "lax" config ships cross-site
    // session cookies with no CSRF defence behind them.
    if (base.cookie.sameSite !== "lax")
        throw new Error(`sameSite defaults to ${base.cookie.sameSite}, expected "lax"`);
    const multi = sessionOptions({ secret, cookiePolicy: { sameSite: "none" } });
    if (multi.cookie.sameSite !== "none")
        throw new Error("sameSite must follow cookiePolicy.sameSite, not a hardcoded value");
}
