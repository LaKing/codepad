# type-determination - toString-tag type predicates on the global ß

Global `ß.is*` type predicates (`ß.isString`, `ß.isArray`, `ß.isObject`, ...) plus `ß.typeof`, all classifying values by their `Object.prototype.toString` tag instead of the unreliable `typeof` operator. Each `ß.<name>.mjs` file exports one function that the core loader installs as the global `ß.<name>`.

## Contracts

- Every predicate compares `Object.prototype.toString.call(value)` against an exact tag — no `typeof`, no `instanceof`.
- `ß.is(value)` is true for everything except `undefined` (`null` passes).
- `ß.isNumber` requires the Number tag AND rejects `NaN`.
- `ß.isFunction` accepts both sync and async functions; `ß.isSyncFunction` / `ß.isAsyncFunction` discriminate. Generator functions (tag `GeneratorFunction`) match none of the three.
- `ß.isObject` is true for anything tagged `[object Object]` — object literals and ordinary class instances alike; false for Array/Date/Map/Set/etc., which carry their own tags.
- `ß.typeof(value)` returns the bare tag name as a string: `"String"`, `"Array"`, `"Null"`, `"Undefined"`, `"AsyncFunction"`, ...

## Pitfalls

