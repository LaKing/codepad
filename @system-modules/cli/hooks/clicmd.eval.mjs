// @DOC CLI command to eval expression (compile-first, auto-returns single expressions)
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

function canCompile(code) {
    try {
        new AsyncFunction(code);
        return true;
    } catch {
        return false;
    }
}

// Heuristic: if the code already looks like a multi-statement function
// body (has an explicit `return`, contains a `;`, or opens with a
// statement keyword like `const`/`let`/`if`/...), don't try to wrap it
// in `return … ` first. The previous order ran the wrapped form first;
// for inputs like
//     const x = await foo();
//     return x;
// the prepended form `return \n const x = …` is *valid* JS (ASI inserts
// a semicolon after the lonely `return`, so the function returns
// `undefined` and the rest is unreachable). canCompile said "yes",
// the wrapped form ran, and the user got `undefined` — silently
// dropping their actual code. Detecting body-shaped input avoids the
// trap; expression-shaped input (`1 + 1`, `await foo()`, etc.) still
// gets the auto-return wrapping.
function looksLikeBody(code) {
    const trimmed = code.trimStart();
    if (/^(?:const|let|var|return|if|for|while|do|switch|try|throw|function|class|async\s+function)\b/.test(trimmed)) return true;
    if (trimmed.includes(";")) return true;
    return false;
}

export default async function ({ args, stdin, user }) {
    if (args[0] !== "eval") return;

    // Optional leading context flag: --system [--principal <name>] (runAsSystem under a
    // declared operator) | --user <email> (that user's permission context). Default:
    // context-less — reads work, writes are refused.
    const { mode, email, principal: name, rest } = this.fun.parseEvalFlags(args.slice(1));
    if (mode === "user" && !email) return { eval: new Error("Usage: eval --user <email> <code>") };
    if (mode === "system" && name === "") return { eval: new Error("Usage: eval --system --principal <name> <code>") };

    let code;
    if (rest[0] === "-" && stdin !== undefined) {
        code = stdin.trimEnd();
    } else {
        code = rest.join(" ");
    }
    if (!code.trim()) return { eval: "Usage: eval [--system [--principal <name>] | --user <email>] <code>" };

    const ctx = await this.run.resolveEvalContext({ mode, email, principal: name, user });
    if (!ctx || ctx.error) return { eval: ctx?.error || new Error("could not resolve eval context") };
    // run wrapper: runs the code in the chosen context. ß.eval binds `this`
    // (the cli module context) inside the evaluated code in every mode, and
    // enters the eval-origin scope INSIDE the context switch, so a promise the
    // snippet leaves floating is reported under this label in every mode.
    // Under --system, `ctx.declared()` is the operator principal this command declared:
    // the wrap's runAsSystem ends it when the code settles, and its `failures` decide
    // the exit status below. Other modes have none and never read an ambient one.
    const origin = this.fun.evalOrigin("eval", code);
    // An operator looks at any module, also at one the cli module does not depend on (core/module-manager.mjs).
    const self = ß.ModuleManager.getModuleContextForResource(this.module, this.file, { role: "operator" });
    const run = (c) => ctx.wrap(() => ß.eval(c, self, origin));
    const answer = async (c) => {
        const result = await run(c);
        return this.fun.principalFailure(ctx.declared?.(), result) || result;
    };

    // Failures use the error-as-value contract: return the Error, and the
    // dispatcher renders it with a FAILED banner and exitCode 1. (Throwing
    // here would be swallowed by the hooks-loader wrapper.) This keeps the
    // CLI usable in scripts: `eval 'expr' && ok || fail`.
    try {
        if (looksLikeBody(code) && canCompile(code)) {
            return { eval: await answer(code) };
        }
        const expressionForm = "return " + code;
        if (canCompile(expressionForm)) {
            return { eval: await answer(expressionForm) };
        }
        if (canCompile(code)) {
            return { eval: await answer(code) };
        }
        // Neither compiles — run expression form to surface the syntax error
        return { eval: await answer(expressionForm) };
    } catch (err) {
        return { eval: err instanceof Error ? err : new Error(String(err)) };
    }
}
