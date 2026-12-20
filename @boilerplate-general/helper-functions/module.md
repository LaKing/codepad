# helper-functions - General-purpose ß.* utility primitives

Stateless one-file-per-helper utilities loaded onto the global `ß` namespace (`ß.<name>.mjs` → `ß.<name>`): deep clone/merge/compare/freeze, dot-path property access, stringification, short non-cryptographic hash ids, slugify/sleep, and the concurrency primitives `perKeyOnce`, `asyncQueue`, `dispose`, `workTracker`, `rateLimiter`. The concurrency primitives carry their full contracts in `/* @DOC */` blocks inside their own files — this file only disambiguates the overlapping helpers.

## Contracts

Several helpers form families — pick the right variant:

- **Deep copy:** `ß.clone` preserves BSON ObjectId/UUID values (reconstructed via `ß.mongodb`) and is fail-soft — functions and any internal error yield `undefined`. Both refusals are **SILENT**: a shared helper's log volume is set by its callers, and the function branch alone produced ~500 lines per boot before log-noise-debt removed it. `undefined` IS the report; the caller is the only frame that knows whether dropping the value matters. `ß.structuredClone` refuses the same way, and additionally clones Map/Set/RegExp while replacing functions and promises with `"#[Function name]"` placeholder strings. `ß.jsonify` (async) reduces a graph to JSON-encodable values: it invokes functions / awaits promises with the given args, turns `undefined` into `null`, and silently drops object keys starting with `@`. `ß.instantiate` (async) recursively invokes (async) functions and awaits promises with the given args, copying plain values.
- **Freezing:** `ß.lock` freezes an own-property graph of objects AND functions with circular-reference protection; `ß.deepFreeze` is the simple recursive variant with no cycle guard.
- **Flattening:** `ß.flattenJson` turns a nested object into one level of `"a→@→b→#1"` keys with every leaf as text (TRUE/FALSE/NULL/UNDEFINED for the non-text leaves, ISO for dates); `ß.unflattenJson` is its inverse on the structure, revives the marker words unless the matching `*Value` option is `false`, compacts a sparse list, and throws (with `error.key`) on a key that is both a scalar and a container or that no locator could have produced. Numbers come back as the text the flattening wrote — the reader that knows the declared types converts them.
- **Dot-path access:** `ß.access(obj, "a.b.c")` is null-safe (returns the first `null`/`undefined` it hits; `null` for a falsy accessor). For a path that may also be an array, or for writing, use `ß.Object.getNestedProperty` / `ß.Object.setNestedProperty` (`object-functions`).
- **Hashing (short id helpers, not content hashes):** `ß.hexHash` → 8 hex chars from an imul mix; `ß.hexHashBase` → the raw integer of the same mix (a Number, despite the name); `ß.shaHash` → only the first 8 hex chars of SHA-256, and with no argument it hashes 16 random bytes (i.e. returns a random 8-char id). `ß.incrementHexId` pads its result to 24 hex chars (BSON ObjectId width).

## Pitfalls

- `ß.compare(a, b)` is a deep-equality predicate returning a boolean — NOT a sort comparator.
- `ß.merge(a, b)`: `null` on either side makes the result `null` (null acts as an eraser); on scalar conflict `b` wins; arrays merge index-wise, they are not concatenated.
- `ß.stringify` is async (it invokes embedded sync/async functions with the given args); `ß.stringifySync` invokes sync functions but rejects AsyncFunctions (logs an error, yields `""`). Both produce single-quoted quasi-JSON — the output is NOT parseable JSON.
- `ß.listKeys(prefix, object)` takes the prefix FIRST, and every returned path starts with `"."` appended to the prefix.
- `ß.extractPrimitives` returns a flat array of stringified values, not an object.
