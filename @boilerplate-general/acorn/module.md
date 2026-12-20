# acorn - JavaScript parser and validator serialization

Exposes the Acorn JavaScript parser as `ß.acorn` and uses it to decompose server-side validate functions into source strings that vuetiform rebuilds on the client as Vuetify `$rules`.

## Contracts

- `ß.acorn.parse()` and `ß.acorn.walk()` are zero-argument thunks: calling them returns the raw acorn `parse` function and the `acorn-walk` namespace. Usage: `const parse = ß.acorn.parse(); parse(code, { ecmaVersion: ... })`.
- `ß.acorn.decomposeFunction(fn)` stringifies `fn`, parses it, and returns `[...paramSources, bodySource]` — exactly the argument list for `new Function(...)`.
- `ß.acorn.validateFunction(validate)` returns a one-element array of function source, used as `$rules` in datafield `vuetify` definitions. The client (vuetiform `functional.mjs`) evaluates it with `new Function(...$rules)()` to obtain a single Vuetify rule that calls the original validator. Scalar-signature validators are invoked as `f(v)`; destructured ones (`function validate({ value })`) are wrapped as `f({ value: v })` so mount-time undefined values do not throw.

## Pitfalls

- `decomposeFunction` (and so `validateFunction`) takes a synchronous named function declaration (`function name(...) {...}`) and throws a `TypeError` naming the reason for anything else: an arrow, a method, an anonymous, async or generator function, a non-function. The throw reaches the definition file that passed it, at load. Source is parsed with `ecmaVersion: "latest"`; what the browser accepts is the browser's limit.
- The serialized validator must be self-contained: it is rebuilt on the client with `new Function`, so closures over server module scope are lost. Pass the standalone validator (e.g. `validateEmail`), not a wrapper that references it.
- `npm.sh` installs `acorn-loose`, but it is not imported or exposed anywhere — there is no `ß.acorn.loose`.
