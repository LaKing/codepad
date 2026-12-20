// @DOC Parse a leading CLI context flag (--system [--principal <name>] | --user <email>) off the args after the verb.
// Sync + pure. `args` is the token list AFTER `eval`/`exec`. Returns { mode, email, principal, rest }:
//   --system                    → { mode: "system", principal: null, rest: <args minus flag> }
//   --system --principal <name> → { mode: "system", principal: <name, "" when missing>, rest: <args minus both> }
//   --user <email>              → { mode: "user", email: <lowercased>, rest: <args minus flag+email> }
//   (none)                      → { mode: null, email: null, principal: null, rest: args }
// Shared by the client (cli.mjs, to find a stdin `-`) and the server hooks: the two must agree.
export default function parseEvalFlags(args) {
    if (args[0] === "--system") {
        if (args[1] === "--principal") return { mode: "system", email: null, principal: String(args[2] ?? "").trim(), rest: args.slice(3) };
        return { mode: "system", email: null, principal: null, rest: args.slice(1) };
    }
    if (args[0] === "--user") return { mode: "user", email: (args[1] || "").toLowerCase().trim(), principal: null, rest: args.slice(2) };
    return { mode: null, email: null, principal: null, rest: args };
}
