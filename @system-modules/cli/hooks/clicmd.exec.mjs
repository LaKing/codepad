// @DOC CLI command to execute file content
import { readFile } from "fs/promises";
import path from "node:path";

export default async function ({ args, cwd, stdin, user }) {
    if (args[0] !== "exec") return;

    // Optional leading context flag: --system [--principal <name>] (runAsSystem under a
    // declared operator) | --user <email> (that user's permission context). Stripped
    // before the file is read.
    const { mode, email, principal: name, rest } = this.fun.parseEvalFlags(args.slice(1));
    if (mode === "user" && !email) return { exec: new Error("Usage: exec --user <email> <file>") };
    if (mode === "system" && name === "") return { exec: new Error("Usage: exec --system --principal <name> <file>") };

    // Failures use the error-as-value contract: return the Error, and the
    // dispatcher renders it with a FAILED banner and exitCode 1. (Throwing
    // here would be swallowed by the hooks-loader wrapper and degrade to a
    // message-less "Bad command".)
    let content;
    if (rest[0] === "-" && stdin !== undefined) {
        content = stdin;
    } else {
        let file = rest[0];
        if (!file) return { exec: new Error("Usage: exec [--system [--principal <name>] | --user <email>] <file> or ... -") };
        // Resolve relative paths against caller's working directory
        if (cwd && !path.isAbsolute(file)) {
            file = path.resolve(cwd, file);
        }
        try {
            content = await readFile(file, "utf8");
        } catch (err) {
            return { exec: new Error("Cannot read file " + file + ": " + err.message) };
        }
    }

    const ctx = await this.run.resolveEvalContext({ mode, email, principal: name, user });
    if (!ctx || ctx.error) return { exec: ctx?.error || new Error("could not resolve eval context") };
    // run wrapper: runs the file in the chosen context. ß.eval binds `this`
    // (the cli module context) inside the evaluated code in every mode; a
    // promise the file leaves floating is reported under this label (see clicmd.eval,
    // also for `ctx.declared()`, the --system principal whose failures set the exit status).
    const origin = this.fun.evalOrigin("exec", rest[0] === "-" && stdin !== undefined ? "-" : rest[0]);
    // An operator looks at any module, also at one the cli module does not depend on (core/module-manager.mjs).
    const self = ß.ModuleManager.getModuleContextForResource(this.module, this.file, { role: "operator" });
    const run = (c) => ctx.wrap(() => ß.eval(c, self, origin));

    try {
        const result = await run(content);
        return { exec: this.fun.principalFailure(ctx.declared?.(), result) || result };
    } catch (err) {
        return { exec: err instanceof Error ? err : new Error(String(err)) };
    }
}
