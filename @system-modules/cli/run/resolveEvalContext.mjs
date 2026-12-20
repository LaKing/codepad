// @DOC Resolve the execution context for an eval/exec run from a parsed context flag.
// Returns { wrap } where wrap(fn) runs fn in the chosen async context, or { error } on failure.
//   mode "system"        → runAsSystem under a declared operator principal (bypass all permission checks)
//   mode "user" + email  → that user's real permission context (ß.hooks.evalUser, the users module)
//   default              → context-less (reads work, writes refused)
// Never throws — always returns { wrap } or { error }.
// NOTE: --user resolution is the users module's `evalUser` hook (hooks@servers): finding a user by email needs the
// database, which this module does not depend on. On a thread without the handler (the worker, or an application
// without users) we return a clear error rather than failing obscurely.
// @hook-optional(evalUser) the handler belongs to the users module; an application without it has no users to resolve.
import { randomUUID } from "node:crypto";

// --system declares an OPERATOR principal (ambient-context include/principal.mjs): named by `--principal <name>`, else by the
// client's OS account (`user`, sent by cli.mjs). No fallback name: a declaration is never guessed, so with neither it is a
// usage error. The run id is minted here, one per invocation; the declaring runAsSystem ends the principal when fn settles.
export default async function resolveEvalContext({ mode, email, principal, user }) {
    if (mode === "system") {
        const name = typeof principal === "string" ? principal : typeof user === "string" ? user.trim() : "";
        if (name === "") return { error: new Error("--system needs an operator name: --principal <name> (this client sent no OS account)") };
        const declared = { kind: "operator", name, run: randomUUID() };
        this.ntc("eval --system as operator:" + declared.name + " run " + declared.run);
        // `declared()`: the principal THIS command's runAsSystem minted, kept for its failures after the code settled.
        // Only --system has one; an unflagged run never looks at an enclosing run's principal.
        let minted = null;
        const wrap = (fn) =>
            ß.context.runAsSystem(
                () => {
                    minted = ß.context().principal;
                    return fn();
                },
                { principal: declared },
            );
        return { wrap, declared: () => minted };
    }

    if (mode === "user") {
        if (!ß.hooks.evalUser) return { error: new Error("--user is unavailable on thread '" + ß.THREAD + "' (no evalUser hook — run it against a server thread, e.g. @admin)") };
        try {
            // The lookup runs under system context (the users collection is permissioned); the returned wrap runs
            // code under the NON-system store. withReport, because the hook pipeline skips a throwing handler.
            const { results, failures } = await ß.context.runAsSystem(() => ß.hooks.evalUser.withReport({ email }));
            if (failures.length > 0) return { error: failures[0].error instanceof Error ? failures[0].error : new Error(String(failures[0].error)) };
            const store = results.evalUser;
            if (!store || !store.user_id) return { error: new Error("No user / resolvable session for email: " + email) };
            return { wrap: (fn) => ß.context.run(store, fn) };
        } catch (e) {
            return { error: e instanceof Error ? e : new Error(String(e)) };
        }
    }

    return { wrap: (fn) => fn() };
}
