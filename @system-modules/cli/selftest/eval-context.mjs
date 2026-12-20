// @DOC Selftest: ß.eval binds its optional thisArg, and the eval/exec commands bind the cli module context as `this`.
export default async function () {
    // ── ß.eval primitive: thisArg becomes the evaluated code's `this` (lives here because
    //    @boilerplate-general selftests load before the selftest loader and never register).
    const ctx = { tag: "ok" };
    if ((await ß.eval("return this", ctx)) !== ctx)
        throw new Error("ß.eval(code, thisArg) must bind thisArg as `this`");
    if ((await ß.eval("return this.double(this.value)", { value: 21, double: (x) => x * 2 })) !== 42)
        throw new Error("methods on the bound `this` must be callable");
    if ((await ß.eval("return 6 * 7")) !== 42)
        throw new Error("ß.eval without thisArg must still evaluate");

    // the evaluated code's `this` is the cli module context
    const moduleName = await this.run.command({ args: ["eval", "return this && this.module"], cwd: "/" });
    if (moduleName.exitCode !== 0) throw new Error("eval reading `this` must exit 0, got " + moduleName.exitCode);
    if (!String(moduleName.response).includes("cli")) throw new Error("eval `this` must be the cli module context, got: " + moduleName.response);

    // and it carries the cross-module accessor
    const ingress = await this.run.command({ args: ["eval", "return typeof this.ingress"], cwd: "/" });
    if (!String(ingress.response).includes("function")) throw new Error("eval `this` must carry .ingress, got: " + ingress.response);

    // ── --system runs the code under runAsSystem; the default does not. `user` is the OS account the
    //    real client (cli.mjs) sends: --system names its operator principal by it.
    const sys = await this.run.command({ args: ["eval", "--system", "return ß.context.isSystem(ß.context())"], cwd: "/", user: "st-cli" });
    if (sys.exitCode !== 0 || !String(sys.response).includes("true")) throw new Error("eval --system must run under runAsSystem, got: " + sys.response);
    const nosys = await this.run.command({ args: ["eval", "return ß.context.isSystem(ß.context())"], cwd: "/" });
    if (!String(nosys.response).includes("false")) throw new Error("eval without --system must not be system, got: " + nosys.response);

    // ── --user <email>: unknown email always fails cleanly (exit 1), on every thread — with the users module's
    //    evalUser hook (no such user) and without it (no resolver on this thread)
    const badUser = await this.run.command({ args: ["eval", "--user", "nobody@example.invalid", "return 1"], cwd: "/" });
    if (badUser.exitCode !== 1) throw new Error("eval --user with an unknown email must fail (exit 1), got " + badUser.exitCode);

    // ── --user with a real user is pinned where the resolution lives: users/selftest@servers/eval-user-context.
}
