// @DOC Regression: the "******" development password needs ALLOW_DEVEL_LOGIN=1 in addition to ß.DEV, and is refused in production in every case.
/* global ß */
import develHook from "../hooks@servers/authenticate.devel.mjs";

function assert(condition, message) {
    if (!condition) throw new Error("devel-login: " + message);
}

// The hook reads the flag synchronously, before its promise is returned. The flag is restored before any
// await, so no login on a live thread can see the test value.
function attempt(flag, credentials) {
    const previous = process.env.ALLOW_DEVEL_LOGIN;
    try {
        if (flag === undefined) delete process.env.ALLOW_DEVEL_LOGIN;
        else process.env.ALLOW_DEVEL_LOGIN = flag;
        return develHook(credentials);
    } finally {
        if (previous === undefined) delete process.env.ALLOW_DEVEL_LOGIN;
        else process.env.ALLOW_DEVEL_LOGIN = previous;
    }
}

export default async function () {
    const valid = { username: "alice", password: "******" };
    for (const flag of [undefined, "", "0", "true"]) {
        assert((await attempt(flag, valid)).username === undefined, "refused with ALLOW_DEVEL_LOGIN=" + flag);
    }
    const allowed = await attempt("1", valid);
    assert(allowed.username === (ß.DEV ? "alice" : undefined), "the flag enables the login in development only");
    assert((await attempt("1", { username: "alice", password: "wrong" })).username === undefined, "wrong password refused");
    assert((await attempt("1", {})).username === undefined, "call without credentials abstains");
}
