// @DOC AST parser utilities using acorn for function analysis
import { parse } from "acorn";
import * as walk from "acorn-walk";

// Refuses instead of answering an empty list: validateFunction would rebuild that as a rule that accepts every
// value, and the definition that passed the wrong thing would never hear of it. The throw reaches the file that
// called, at load. Only a synchronous declaration has the shape the client rebuilds: an arrow, a method or an
// anonymous function stringifies to something else, and an async or generator body cannot run in `new Function`.
function refuse(code, why) {
    return new TypeError("ß.acorn.decomposeFunction: a synchronous `function name(…) {…}` declaration is required — " + why + ": " + String(code).slice(0, 80));
}

function decomposeFunction(fn) {
    if (typeof fn !== "function") throw refuse(fn, "got " + (fn === null ? "null" : typeof fn));
    const code = fn.toString();
    let node;
    try {
        node = parse(code, { ecmaVersion: "latest" }).body[0];
    } catch (e) {
        throw refuse(code, "its source does not parse as a statement (" + e.message + ")");
    }

    if (node?.type !== "FunctionDeclaration") throw refuse(code, "got " + (node?.type ?? "nothing"));
    if (node.async || node.generator) throw refuse(code, "got " + (node.async ? "an async" : "a generator") + " function");

    const params = node.params.map((param) => {
        return code.substring(param.start, param.end);
    });

    const body = code.substring(node.body.start + 1, node.body.end - 1).trim();

    return [...params, body];
}

function validateFunction(validate) {
    const validateFn = decomposeFunction(validate);
    const firstParam = (validateFn[0] || "").trim();
    const expectsWrappedValue = firstParam.startsWith("{") || firstParam.startsWith("[");
    // Vuetify rules are invoked as `rule(rawValue)`, while collection
    // validators in this codebase use both `validate(rawValue)` and
    // `validate({ value })`. Preserve the scalar signature, but wrap
    // destructured validators so mount-time undefined values do not throw.
    const innerFn = "new Function(" + validateFn.map((part) => JSON.stringify(part)).join(",") + ")";
    const arg = expectsWrappedValue ? "{ value: v }" : "v";
    const $rules = ["var f = " + innerFn + "; return [function (v) { return f(" + arg + "); }]"];
    return $rules;
}

export default {
    parse: () => parse,
    walk: () => walk,
    decomposeFunction,
    validateFunction,
};
