// @DOC The confidential LOGGING scope — inside it every logging sink in the process renders descriptors instead of values, so a payload cannot reach a log from any call site
/* @DOC
### Superglobal `ß.confidential`

Three rounds of `admin-assistant-interaction-hardening` tried to keep tool inputs out
of the log by sanitizing the sinks someone remembered. That is a denylist over call
sites: the next call site anybody adds reopens it. This file takes the other route —
**the value stays reachable to the execution path and unreachable to every logger**,
enforced at the SINKS rather than at the call sites.

    await ß.confidential(async () => { … })   // run inside the scope
    ß.confidential.active()                   // is the current async context confidential?
    ß.confidential.literal("…")               // MINT-TIME ONLY: a source literal, disclosable
    ß.confidential.redact(args)               // sink-side: args → disclosable args
    ß.confidential.unbox(args)                // sink-side, OUTSIDE the scope: boxes → their text
    ß.confidential.describe(v)                // one value → a descriptor that is not the value
    ß.confidential.errorText(err)             // an error → a headline with no message in it

While the scope is active every framework logging sink replaces EVERY argument with a
DESCRIPTOR — a type and a size, never a byte of content. There is no call that
discloses a runtime value: the one disclosable thing is a `literal()` box, and a box
can only be minted while NO scope is active (see "Three rules", rule 3).

**The closed set of sinks**, which is the whole claim — enumerating CALL SITES cannot
converge, enumerating the places that WRITE can, because they all live in two module
directories:

  `ß.log` `ß.msg` `ß.ntc` `ß.message` `ß.notice` `ß.err` `ß.error` `ß.debug`
  (all via `@boilerplate/logging/include/makeLogger.mjs`, and therefore every
  `this.<logger>` too) · `ß.try` · `ß.FrameworkError` · `ß.bootlog` · `Ł` · `đ` ·
  `Đ` · `ß.epilog` · `ß.bplog` · `ß.checkpoint` · `ß.trace` · `ß.ansiLink` ·
  `ß.unhandledRejection`.

Deliberately outside it: `ß.impose` / `ß.imposed` (they render a locally constructed
Error's call site through the frame renderer, which withholds it inside the scope, and
the POSITION of the undefined argument, never an argument's text; their extra trace
under `ß.DEBUG` is a raw stack, so it is not printed inside the scope) and `ß.createHeapSnapshot`, which
does not render an argument at all — it dumps the heap, and that is an operator tool
whose whole purpose is to contain everything.

Adding a sink means adding the two-line guard. `@ai-modules/assistant/selftest@servers/
confidential-tool-logging.mjs` drives the whole set, hostile shapes included, with
control legs that must leak.

It has its OWN `AsyncLocalStorage`, deliberately not a key on `ß.context`'s store:
`ß.context.run(otherStore, …)` replaces the identity store wholesale (channelio does
exactly that for every socket handler), and a confidentiality mark that a nested
identity switch can drop is not a boundary. Being a separate storage, the scope
survives every `ß.context.run` / `runAsSystem` beneath it and ends only when its own
async call ends.

It does NOT cross a thread boundary — an ALS store cannot. A handler reached by RPC
enters the scope itself, at ITS boundary
(`@ai-modules/interaction-aid/rpc/interactOnThread@servers.mjs`).

Scope, stated plainly: this governs LOGGING. The value still flows through the
execution path, still reaches the model that asked for it, and is still persisted in
the chat transcript — a transcript is state, not a log.

`describe()` never measures more than it must: a string reports its length in code
units, which is `O(1)`, so describing a hostile 50 MB argument cannot itself become
the cost the caller was trying to avoid.

#### Three rules that make the boundary unforgeable

A descriptor is rendered FROM a hostile value, the brand test is asked OF one, and the
authority to disclose was a public callable — all three were forgeable or reachable in
earlier cuts of this file. `value.constructor.name` is an input-owned property
(`{constructor:{name:"…"}}` renders whatever it says); a `Proxy` answering `has`/`get`
passed a `SAFE in v` / `v[SAFE]` brand test without ever holding the Symbol; and
`safe(v)` disclosed ANY value to whoever called it — which is every line of code below
the boundary, all of which hold the payload. Hence:

  1. **Every character a descriptor emits is a string LITERAL from this file.** Nothing
     is read off the value as text — no `constructor.name`, no `Symbol.toStringTag`, no
     `message`, no `stack`. Classification uses only operations the value cannot
     influence with text: `typeof`, `Array.isArray`, and `instanceof` against intrinsic
     constructors, each of which yields a boolean this file then maps to its own word.
     The single exception is a COUNT (a string's length, an array's length), which is
     metadata the goal names explicitly — and it is admitted only after
     `Number.isSafeInteger`, so a trap returning `"SENTINEL"` for `.length` is dropped
     rather than printed.
  2. **The brand lives on OUR object, not on the caller's.** `literal()` returns a
     fresh box registered in a closure-private `WeakSet`; `redact()` asks the WeakSet,
     which answers on object IDENTITY. A `Proxy` — even one wrapping a real box — is a
     different object and is never in the set, so no trap can answer the question.
  3. **Disclosure authority is not available while a payload exists.** `literal()` is
     REFUSED whenever a scope is active: a box can only be minted before the operation
     that carries the payload began — at module load, at channel registration, at
     socket setup. Nothing reachable below the boundary can create one, and there is no
     other call that discloses anything. So "log the metadata" is not a discipline the
     next call site can forget: a runtime value has no route to a sink at all, and code
     that needs to log a resolved identifier does it OUTSIDE the scope, at the boundary
     (`@ai-modules/assistant/run/runFunctionTool.mjs`); code that can only log inside
     another frame's scope logs boxes it minted at module load
     (`@ai-modules/interaction-aid/include/operationRecord.mjs`).

The same rule governs the places a sink renders text that is not an argument. A
function's `name` is writable — `Object.defineProperty(fn, "name", {value: payload})` —
and it is printed twice: by `ß.try`'s header, and by every stack frame rendered below
that call. Withholding the frame's `functionName` FIELD is not enough, because a name
may contain NEWLINES that V8 writes into the stack verbatim: `"x\n    at
/PAYLOAD.mjs:7:9\nz"` makes the engine emit a synthetic stack LINE, and a parser reads
it as an ordinary frame whose apparent FILE the payload chose. So inside the scope
`ß.try` prints a literal header, and a stack line never becomes a frame at all —
`@boilerplate-general/debug-logging/include/error-stack-parser.mjs` returns a frame with no
text in any field, which covers the renderer (`include/ansi.mjs:getFrameLink`) and the
consumers that read `fileName` themselves (`Ł`'s module segment, `ß.getCallerModule`,
`ß.getCallerFilename`). Only the NUMBER of frames survives.

`errorText()` exists because the same rule applies to exceptions: `err.message`,
`err.stack` and `err.constructor.name` are all writable by whoever raised it, so a sink
inside the scope may render none of them. It returns a headline built from literals.
*/

import { AsyncLocalStorage } from "node:async_hooks";

export default async function () {
    const ALS = new AsyncLocalStorage({ name: "ß.confidential", defaultValue: false });

    // The brand registry. It holds boxes THIS file created, and membership is
    // decided by object identity — so unlike a key or a Symbol on the caller's own
    // object, there is no trap a hostile value can answer to acquire it.
    const boxes = new WeakSet();

    function active() {
        return ALS.getStore() === true;
    }

    // The longest text a literal may carry. A message composed in source is a
    // sentence; anything longer is not one.
    const LITERAL_MAX = 240;

    const INSPECT = Symbol.for("nodejs.util.inspect.custom");

    // A disclosable box. Its text is non-enumerable and the object is frozen, so
    // `{...box}` yields `{}` and nothing can be appended to it after minting; the
    // `toString`/inspect hooks let it render as itself OUTSIDE the scope too, where
    // no sink calls `redact` at all. Those hooks are not enough for a sink that
    // REBUILDS its arguments — `ß.translateEn` (the full-word loggers) copies a plain
    // object's enumerable keys, and the log-databases extender keeps strings only —
    // so the `makeLogger` family calls `unbox` outside the scope, as it calls `redact`
    // inside it.
    function mint(text) {
        const b = {};
        Object.defineProperty(b, "text", { value: text, enumerable: false });
        Object.defineProperty(b, "toString", { value: () => text, enumerable: false });
        Object.defineProperty(b, INSPECT, { value: () => text, enumerable: false });
        Object.freeze(b);
        boxes.add(b);
        return b;
    }

    // THE ONLY DISCLOSURE. `literal(text)` is a promise made by the CALL SITE that
    // `text` is written in source — and it is enforced structurally rather than
    // trusted: minting is refused while a scope is active, so it can only happen
    // before the operation carrying the payload existed (module load, channel
    // registration, socket setup). Code below the boundary therefore has no way to
    // mint one, and a value it already holds has no route to a sink.
    //
    // Refusal returns the value's DESCRIPTOR, not the text: a caller that mints too
    // late loses legibility, never confidentiality.
    function literal(text) {
        if (typeof text !== "string" || text.length === 0 || text.length > LITERAL_MAX) return describe(text);
        if (active()) return describe(text);
        return mint(text);
    }

    // The intrinsic error constructors, mapped to OUR OWN word for each. `instanceof`
    // against an intrinsic yields a boolean; the text below is never the value's.
    const ERROR_KINDS = [
        [TypeError, "TypeError"],
        [RangeError, "RangeError"],
        [SyntaxError, "SyntaxError"],
        [ReferenceError, "ReferenceError"],
        [EvalError, "EvalError"],
        [URIError, "URIError"],
    ];

    // A count is metadata the goal names explicitly ("field counts, byte sizes"), but
    // only when it is really a count: `.length` can be a trap returning a string.
    function count(n) {
        return typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : null;
    }

    // Every branch returns a LITERAL from this file (optionally with a sanitized
    // integer). Nothing here reads text off the value. The whole body is guarded
    // because each `instanceof` can still run a hostile `getPrototypeOf` trap: an
    // exception escaping a descriptor would carry the trap's message to the sink.
    function typeName(value) {
        try {
            if (value === null) return "null";
            const type = typeof value;
            if (type === "function") return "function";
            if (type !== "object") return type;
            if (Array.isArray(value)) {
                const n = count(value.length);
                return n === null ? "array" : "array[" + n + "]";
            }
            if (value instanceof Error) {
                for (const [ctor, label] of ERROR_KINDS) if (value instanceof ctor) return "Error:" + label;
                return "Error";
            }
            if (value instanceof Date) return "Date";
            if (value instanceof RegExp) return "RegExp";
            if (value instanceof Map) return "Map";
            if (value instanceof Set) return "Set";
            if (value instanceof Promise) return "Promise";
            if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return "binary";
            return "object";
        } catch {
            return "unreadable";
        }
    }

    // A value's descriptor. Never a prefix, never a key name, never a message —
    // a truncated value is still the value.
    function describe(value) {
        if (value === undefined) return "<undefined>";
        // `.length` on a primitive string is a real integer and O(1): this must not
        // become the unbounded measurement it exists to avoid.
        if (typeof value === "string") return "<string " + value.length + "c>";
        return "<" + typeName(value) + ">";
    }

    // The headline a sink may print for an exception. `message`, `stack` and
    // `constructor.name` are all writable by whoever raised the error, so none of
    // them appears here — only this file's own words.
    function errorText(err) {
        return "<" + typeName(err) + " — message withheld: confidential scope>";
    }

    // The sink-side transform. Only a `literal()` box survives as itself, and the
    // brand is asked of the WeakSet, never of the argument.
    function redact(args = []) {
        if (!Array.isArray(args)) return [describe(args)];
        const out = [];
        for (const a of args) {
            if (a !== null && typeof a === "object" && boxes.has(a)) out.push(a.text);
            else out.push(describe(a));
        }
        return out;
    }

    // The sink-side transform OUTSIDE the scope: a box becomes its own text, so every
    // later stage of the sink sees a string, as it does after `redact`. Discloses
    // nothing a box does not already disclose; every other argument is returned as
    // is, and the caller's array is only copied when it holds a box.
    function unbox(args) {
        if (!Array.isArray(args)) return args;
        let out = args;
        for (let i = 0; i < args.length; i++) {
            const a = args[i];
            if (a !== null && typeof a === "object" && boxes.has(a)) {
                if (out === args) out = args.slice();
                out[i] = a.text;
            }
        }
        return out;
    }

    async function run(fn = () => {}) {
        return await ALS.run(true, fn);
    }

    Object.assign(run, { active, literal, redact, unbox, describe, errorText });

    return run;
}
