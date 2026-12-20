// @DOC Selftest: CLI error-as-value contract — eval errors must yield exitCode 1, successes exitCode 0 (hook throws are swallowed by the loader, so Errors travel as values).
export default async function () {
    const bad = await this.run.command({ args: ["eval", "nosuchvariable + 1"], cwd: "/" });
    if (bad.exitCode !== 1) throw new Error("eval of an undefined variable must exit 1, got " + bad.exitCode);
    if (!String(bad.response).includes("nosuchvariable")) throw new Error("error response must carry the message, got: " + bad.response);

    const good = await this.run.command({ args: ["eval", "1 + 1"], cwd: "/" });
    if (good.exitCode !== 0) throw new Error("successful eval must exit 0, got " + good.exitCode);

    const badCommand = await this.run.command({ args: ["nosuchcommand"], cwd: "/" });
    if (badCommand.exitCode !== 1) throw new Error("unknown command must exit 1, got " + badCommand.exitCode);
}
