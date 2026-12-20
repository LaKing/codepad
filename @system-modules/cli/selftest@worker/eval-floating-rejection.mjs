// @DOC Selftest: a promise a CLI eval leaves floating may reject after the command returned without killing the thread (one attributed đ), while every other unhandled rejection stays classified fatal.
// On the worker only (cli.sh's default thread): part (b) raises REAL unhandled rejections, so a broken handler
// would exit this thread with 110. Part (a) runs first and throws before any rejection is raised when the
// classifier itself is wrong, which keeps that failure a plain test failure.
const GATE_KEY = "cli.selftest.eval-floating-rejection.gate";
const GATE = Symbol.for(GATE_KEY);

function expectKind(verdict, kind, origin, what) {
    if (!verdict || verdict.kind !== kind || verdict.fatal !== (kind === "fatal")) throw new Error(what + ": expected " + kind + ", got " + JSON.stringify(verdict));
    if (origin !== undefined && verdict.origin !== origin) throw new Error(what + ": expected origin " + origin + ", got " + JSON.stringify(verdict));
}

export default async function () {
    const policy = ß.unhandledRejection;
    const probe = "return ß.unhandledRejection.classify(new Error('probe'))";

    // ── (a) the classifier, no rejection raised
    expectKind(policy.classify(new Error("plain")), "fatal", undefined, "a non-eval rejection");
    expectKind(policy.classify(null), "fatal", undefined, "a null reason outside an eval");
    expectKind(policy.classify(policy.markNonFatal(new Error("tagged"), "selftest")), "non-fatal", undefined, "a markNonFatal reason");
    expectKind(policy.classify(policy.markNonFatal(new Error("empty marker"), "")), "fatal", undefined, "an empty markNonFatal marker outside an eval");
    expectKind(await ß.eval(probe, undefined, "probe origin"), "eval", "probe origin", "inside ß.eval");
    expectKind(await ß.eval(probe), "eval", "ß.eval: " + probe, "inside ß.eval without an origin");
    // the --system wrap (runAsSystem) and the --user wrap (ß.context.run, resolveEvalContext's shape), around and inside
    const inner = "return ß.context.runAsSystem(() => ß.context.run({ user_id: 'selftest', permissions: {} }, () => ß.unhandledRejection.classify(null)))";
    expectKind(await ß.context.runAsSystem(() => ß.eval(inner, undefined, "sys")), "eval", "sys", "--system around, switches inside");
    expectKind(await ß.context.run({ user_id: "selftest", permissions: {} }, () => ß.eval(inner, undefined, "user")), "eval", "user", "--user around, switches inside");
    // the scope ends with the eval: the caller is not marked afterwards
    expectKind(policy.classify(new Error("after")), "fatal", undefined, "after an eval returned");

    // ── (b) real floating rejections through the eval command, released only after the command returned
    let release;
    globalThis[GATE] = new Promise((resolve) => (release = resolve));
    try {
        const { errors } = await ß.selftest.captureErrors(async () => {
            const sink = ß.context().logCapture;
            for (const flags of [[], ["--system"]]) {
                const mode = flags[0] || "default";
                // the IIFE's promise is created inside the eval; it waits on the gate the test opens below
                const snippet = `(async () => { await globalThis[Symbol.for("${GATE_KEY}")]; throw new Error("cli-eval-floating-probe ${mode}") })(); return 1`;
                // `user`: the OS account the real client sends, which names the --system operator principal
                const r = await this.run.command({ args: ["eval", ...flags, snippet], cwd: "/", user: "st-cli" });
                if (r.exitCode !== 0 || !String(r.response).includes("1")) throw new Error("eval " + mode + " must return 1 with exit 0, got " + r.exitCode + ": " + r.response);
            }
            if (sink.length !== 0) throw new Error("nothing may reject before the gate opens, got " + sink.length);
            release();
            for (let waited = 0; sink.length < 2 && waited < 2000; waited += 20) await new Promise((resolve) => setTimeout(resolve, 20));
            await new Promise((resolve) => setTimeout(resolve, 50));
        });
        if (errors.length !== 2) throw new Error("expected exactly one đ per floating rejection (2), got " + errors.length);
        for (const mode of ["default", "--system"]) {
            const entry = errors.find((e) => e.error?.message === "cli-eval-floating-probe " + mode);
            if (!entry || entry.source !== "đ") throw new Error("no đ report for the " + mode + " probe: " + JSON.stringify(errors.map((e) => e.error?.message)));
            const text = (entry.args || []).join(" ");
            if (!text.includes("unhandledRejection from cli eval: (async () => {")) throw new Error("the " + mode + " report must name the eval's first line, got: " + text);
        }
    } finally {
        delete globalThis[GATE];
    }
    // reaching this line is the survival proof: a fatal classification would have exited the thread with 110
}
