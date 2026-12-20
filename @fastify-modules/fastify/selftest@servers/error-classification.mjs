// @DOC Selftest: the Fastify error handler CLASSIFIES before it logs — a 4xx produces no line at all, a non-4xx exactly one đ carrying safe context.
/* global ß */
//
// The handler used to `đ(error)` first and split 4xx/5xx afterwards, so a client's
// malformed URL earned the same boxed red report as a genuine server fault: on the
// prod host every boxed report in the log was one @fastify/static canonical-path 403,
// 32 out of 32. This pins the repaired order from both sides.
//
// TWO ORACLES, and the split is forced rather than chosen.
//
// 1. The 403 is produced by the REAL guard on the installed @fastify/static (10.1.2),
//    reached exactly the way production reaches it — `reply.sendFile(<root-relative
//    string>, { root })`, `route.index.mjs:85` — and through a FIXED string, because
//    `inject()` normalises a URL before routing: `//app.js` and `/./x.js` (step 0's
//    table, taken on the prod host's older @fastify/static) never reach the guard
//    here. That the PRODUCTION handler is what answered it is proved by the body's
//    EXACT key set: `{error, statusCode}` and nothing else, where Fastify's own
//    serializer would add `message` (and usually `code`).
//
// 2. Every đ-COUNT assertion runs against the production handler captured off a stub
//    `setErrorHandler` and driven with stub request/reply objects — which is what the
//    acceptance criterion asks for ("it runs without a live socket, against stubs")
//    and what keeps the oracle deterministic: the handler runs on this test's own
//    stack, synchronously inside its own capture scope. It also means no 5xx is ever
//    provoked through `inject()`, which would write a real box into `project.log` —
//    precisely what this workflow arms `verify.sh` to fail on.
//
//    (An earlier revision of this comment blamed `ß.context` for reaching an
//    inject-driven handler "in some orderings and not others". That was wrong, and
//    the correction is worth carrying because the real rule is a trap: see the
//    `inject()` Pitfall in `module.md`. `ALS.run(store, () => app.inject(…))` — a
//    callback that merely RETURNS light-my-request's chain — loses the store, because
//    `inject()` without a callback dispatches on `.then()`, which the caller's `await`
//    invokes after `run()` has already returned. `async () => await app.inject(…)`
//    and the callback form keep it, deterministically and in both the route and the
//    error handler; a plain AsyncLocalStorage behaves identically, so nothing about
//    `ß.context` is implicated. This test's own body is the awaited shape, which is
//    why the marker below arrives — and it asserts that rather than assuming it.)
//
// The `ip` claim survives the split intact, and is stronger for it: the value fed to
// the stub request is FASTIFY'S OWN `request.ip`, read back from a real `inject()`
// with a forwarded header on a `trustProxy` instance, and the stub additionally
// carries a CONTRADICTORY `x-forwarded-for` — so a handler that parsed headers itself
// would report a different address than the one asserted.
//
// AC3 ("a 4xx produces no per-request log line at all, of any colour") is pinned in
// two halves, because captureErrors only sees fd 2: the đ/red half by the stubbed 4xx
// captures being empty, and the fd-1 half by the thread's tests.log not growing
// across the real 403 requests (a gray or green line inside a registered selftest is
// written there, makeLogger.mjs:130). That second half is only evidence if the
// selftest marker actually REACHES the inject-driven handler — otherwise an fd-1 line
// emitted there would be routed operationally and the size comparison could never see
// it — so the guard route reports the `logTest` it observes and the test asserts it
// equals its own key BEFORE reading the sink. A run where the marker did not arrive
// fails here instead of passing on an unobservable pin. The 4xx branch of the handler
// contains no logger call at all.
import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { resolve } from "node:path";
import setError500 from "../run/setError500.mjs";

function assert(condition, message) {
    if (!condition) throw new Error("error-classification: " + message);
}

// The per-thread selftest sink (makeLogger.mjs:30-42). Opened lazily with "w" on the
// first diverted line, so "not there yet" is an ordinary answer.
function testsSinkSize() {
    assert(typeof ß.BPLOG === "string" && ß.BPLOG.length > 0, "the thread attempt log directory must be set");
    const path = resolve(ß.BPLOG, "tests.log");
    if (!existsSync(path)) return -1;
    return statSync(path).size;
}

// Production's call shape: a root-relative string with a NON-LEADING ".." segment,
// which is what @fastify/static refuses (index.js:263-265) — @fastify/send would
// normalise it away before its own leading-".." guard ran, so the route guard would
// be skipped while the file was served.
const SHAPES = { dotdot: "a/../app.js", nested: "assets/../../app.js" };

function stubRequest(over = {}) {
    return { method: "GET", id: "req-stub", ip: "198.51.100.7", url: "/stub?token=STUB-SECRET", headers: {}, ...over };
}

function stubReply(sent = false) {
    const state = { status: null, body: undefined, sent, headers: {}, raw: { headersSent: false } };
    const reply = {
        state,
        raw: state.raw,
        get sent() {
            return state.sent;
        },
        status(code) {
            state.status = code;
            return reply;
        },
        header(key, value) {
            state.headers[key] = value;
            return reply;
        },
        send(payload) {
            state.body = payload;
            state.sent = true;
            return reply;
        },
    };
    return reply;
}

export default async function () {
    // @fastify/static requires an ABSOLUTE root (index.js:255 falls to
    // callNotFound otherwise, and the plugin refuses a relative one outright).
    const scratchRoot = resolve(ß.CWD || process.cwd(), ß.RUNTIME.temporary);
    mkdirSync(scratchRoot, { recursive: true });
    const root = mkdtempSync(scratchRoot + "/error-classification-");

    const app = Fastify({ trustProxy: true });
    await app.register(fastifyStatic, { root, serve: false });

    // Fastify's OWN resolution of the two request fields the report carries, read
    // back and then fed to the stub cases — no route here ever throws, so this
    // instance cannot produce a 5xx and therefore cannot write a box.
    app.get("/echo", async (request) => ({ ip: request.ip, id: request.id, url: request.url }));
    // `observedMarker` is the fd-1 pin's PRECONDITION, read where it matters: inside a
    // handler this test drives through inject(). See the AC3 note above.
    let observedMarker = null;
    app.get("/guard/:shape", async (request, reply) => {
        observedMarker = ß.context()?.logTest ?? null;
        const shape = request.params.shape;
        assert(Object.hasOwn(SHAPES, shape), "unknown guard shape " + shape);
        return reply.sendFile(SHAPES[shape], { root });
    });
    // THE PRODUCTION HANDLER, installed on a real instance.
    await setError500.call({ fastify: app });

    // …and captured off a stub, so the guard branches can be driven directly.
    let handler = null;
    await setError500.call({
        fastify: {
            setErrorHandler(fn) {
                handler = fn;
            },
        },
    });
    assert(typeof handler === "function", "setError500 did not install an error handler");

    try {
        // ── AC1/AC3: the real canonical-path 403 is unchanged and SILENT ──
        const sinkBefore = testsSinkSize();
        for (const shape of Object.keys(SHAPES)) {
            const response = await app.inject({ method: "GET", url: "/guard/" + shape });
            assert(response.statusCode === 403, "a non-canonical path must still be refused with 403, got " + response.statusCode);
            const body = response.json();
            // EXACT key set: this is what proves the production handler answered it
            // rather than Fastify's own serializer, which adds `message` (and `code`).
            const bodyKeys = Object.keys(body).sort().join(",");
            assert(bodyKeys === "error,statusCode", "the 403 must be answered by the production handler ({error,statusCode} and nothing else), got " + JSON.stringify(body));
            assert(body.error === "Forbidden" && body.statusCode === 403, "the 403 body must still carry the client-safe message, got " + JSON.stringify(body));
        }
        // The pin's precondition: an fd-1 line emitted inside that handler would have
        // been written to THIS sink, so the size comparison below can observe one.
        const ownMarker = ß.context()?.logTest ?? null;
        assert(typeof ownMarker === "string" && ownMarker !== "", "the selftest runner did not mark this test (logTest is " + JSON.stringify(ownMarker) + ")");
        assert(
            observedMarker === ownMarker,
            "the selftest marker did not reach the inject-driven handler (" +
                JSON.stringify(observedMarker) +
                " ≠ " +
                JSON.stringify(ownMarker) +
                "), so the tests.log pin below could not observe an fd-1 line and is not evidence",
        );
        const sinkAfter = testsSinkSize();
        assert(
            sinkAfter === sinkBefore,
            "a 4xx wrote a non-red line to the selftest sink (" + sinkBefore + " → " + sinkAfter + " bytes) — AC3 is 'no per-request log line at all, of any colour'",
        );

        // Fastify's own answers for a forwarded request on a trustProxy instance.
        const echo = (await app.inject({ method: "GET", url: "/echo?token=SECRET-DO-NOT-LOG", remoteAddress: "127.0.0.1", headers: { "x-forwarded-for": "198.51.100.7" } })).json();
        assert(echo.ip === "198.51.100.7", "the fixture is wrong: fastify did not resolve the forwarded address, got " + echo.ip);
        assert(String(echo.url).includes("?"), "the fixture is wrong: request.url must carry the query string, got " + echo.url);

        // ── AC4/AC5: one đ for a real 500, with enumerated, secret-free context ──
        // The stub carries fastify's own ip/id/url AND a contradictory forwarded
        // header, so a handler reading headers itself would report 1.1.1.1.
        const request500 = stubRequest({ ip: echo.ip, id: echo.id, url: echo.url, headers: { "x-forwarded-for": "1.1.1.1", accept: "application/json" } });
        const reply500 = stubReply();
        const boom = await ß.selftest.captureErrors(() => handler(new Error("selftest: deliberate 500"), request500, reply500));
        assert(boom.errors.length === 1, "a 500 must produce EXACTLY one report, got " + boom.errors.length);
        assert(boom.errors[0].source === "đ", "a 500 must be reported as a đ box, got " + boom.errors[0].source);
        const ctx = boom.errors[0].args[0];
        const keys = Object.keys(ctx).sort().join(",");
        assert(keys === "id,ip,method,path,statusCode", "the đ context must carry exactly method/id/statusCode/ip/path, got " + keys);
        assert(ctx.method === "GET", "the report must carry the method, got " + ctx.method);
        assert(ctx.id === echo.id, "the report must carry fastify's own request id (" + echo.id + "), got " + ctx.id);
        assert(ctx.statusCode === 500, "the report must carry the status, got " + ctx.statusCode);
        assert(ctx.ip === echo.ip, "the report must carry request.ip as fastify resolved it (" + echo.ip + "), got " + ctx.ip + " — a hand-rolled header read would give 1.1.1.1");
        assert(ctx.path === "/echo", "the report must carry the path with its QUERY STRING REMOVED, got " + ctx.path);
        const rendered = JSON.stringify({ args: boom.errors[0].args, message: boom.errors[0].error?.message });
        assert(!rendered.includes("SECRET-DO-NOT-LOG"), "a query-string value reached the report: " + rendered);
        assert(!rendered.includes("?"), "a query string reached the report: " + rendered);
        assert(reply500.state.status === 500, "the 500 reply must still be a 500, got " + reply500.state.status);
        assert(reply500.state.body.error === "Internal Server Error", "a 5xx must never expose internals, got " + JSON.stringify(reply500.state.body));

        // The HTML branch of the same 500 — one report, the error page, no leakage.
        const replyHtml = stubReply();
        const html = await ß.selftest.captureErrors(() => handler(new Error("selftest: deliberate 500"), stubRequest({ ip: echo.ip, id: echo.id, url: "/x" }), replyHtml));
        assert(html.errors.length === 1, "the HTML 500 branch must also produce exactly one report, got " + html.errors.length);
        assert(replyHtml.state.status === 500 && String(replyHtml.state.body).includes("500"), "the HTML 500 branch must still render the error page");
        assert(replyHtml.state.headers["Content-Type"] === "text/html", "the HTML 500 branch must set its content type, got " + replyHtml.state.headers["Content-Type"]);

        // ── AC2/AC3: stubbed 4xx through the production handler ──
        for (const statusCode of [400, 403, 404, 429]) {
            const reply = stubReply();
            const captured = await ß.selftest.captureErrors(() => handler(Object.assign(new Error("Forbidden"), { statusCode }), stubRequest(), reply));
            assert(captured.errors.length === 0, "a " + statusCode + " must produce no report, got " + JSON.stringify(captured.errors.map((e) => e.source)));
            assert(reply.state.status === statusCode, "a " + statusCode + " must reply with its own status, got " + reply.state.status);
            assert(
                reply.state.body.statusCode === statusCode && reply.state.body.error === "Forbidden",
                "a " + statusCode + " must return the client-safe message, got " + JSON.stringify(reply.state.body),
            );
        }

        // ── ERR_HTTP_HEADERS_SENT is no longer swallowed: it is a defect (a second
        //    response), so it gets its one report, and the headersSent guard still
        //    keeps the handler from answering a third time ──
        {
            const reply = stubReply();
            reply.raw.headersSent = true;
            const captured = await ß.selftest.captureErrors(() => handler(Object.assign(new Error("headers sent"), { code: "ERR_HTTP_HEADERS_SENT" }), stubRequest(), reply));
            assert(captured.errors.length === 1, "ERR_HTTP_HEADERS_SENT must produce exactly one report, got " + captured.errors.length);
            assert(reply.state.status === null, "ERR_HTTP_HEADERS_SENT on a response whose headers went out must send nothing");
        }

        // ── Constraint: the reply.sent guard keeps its position — a 5xx whose
        //    headers already went out is still DIAGNOSED, and a 4xx still is not ──
        {
            const reply = stubReply(true);
            const captured = await ß.selftest.captureErrors(() => handler(new Error("late 500"), stubRequest(), reply));
            assert(captured.errors.length === 1, "a 5xx on an already-sent reply must still produce its one report, got " + captured.errors.length);
            assert(reply.state.status === null, "a 5xx on an already-sent reply must send nothing further");
        }
        {
            const reply = stubReply(true);
            const captured = await ß.selftest.captureErrors(() => handler(Object.assign(new Error("late 404"), { statusCode: 404 }), stubRequest(), reply));
            assert(captured.errors.length === 0, "a 4xx on an already-sent reply must still produce no report, got " + captured.errors.length);
            assert(reply.state.status === null, "a 4xx on an already-sent reply must send nothing further");
        }
    } finally {
        await app.close();
        rmSync(root, { recursive: true, force: true });
    }
}
