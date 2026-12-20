// @DOC Async eval via the dynamic function constructor; optional thisArg becomes the code's `this`
// WARNING: Executes code with full Node.js access. No sandbox, no timeout.
// Used exclusively by the CLI module (Unix domain socket — requires filesystem access).
// Must never be exposed to untrusted or user-supplied input.
// thisArg is bound as `this` inside the evaluated code — the CLI passes its module context, so a
// snippet can reach a peer via this.ingress(ß.module.X).run.proc(), use this.log/this.err, etc.
// Omitted (undefined) → `this` is the global object, as before.
// origin labels the run for the rejection policy: the code runs inside ß.unhandledRejection.evalScope, so a
// promise it leaves floating may reject after the eval returned without exiting the thread — it is reported once
// with đ under this label. The scope grants nothing; access and permission context are the caller's.
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

function firstLine(code) {
    const line = String(code).trim().split("\n")[0].trim();
    return line.length > 120 ? line.slice(0, 119) + "…" : line;
}

export default async function bp_eval(code, thisArg, origin) {
    const label = origin === null || origin === undefined ? "ß.eval: " + firstLine(code) : origin;
    return await ß.unhandledRejection.evalScope(label, () => AsyncFunction(code).call(thisArg));
}
