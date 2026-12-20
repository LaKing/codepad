// @DOC Soft-seal a namespace root — top-level data-property lock
/* @DOC
## Seal

Walks the OWN properties of the root object (the global `ß` namespace) at
the end of the boot sequence and makes every data-property binding
non-writable and non-configurable. The descriptor change is at the
property level: `Object.defineProperty(obj, key, { writable: false,
configurable: false, … })`. Even a later `defineProperty` attempt with
matching args fails because `configurable: false`.

**This is a top-level soft lock, not a deep freeze.** The seal catches
the common "someone reassigns `ß.basedata`" footgun. It does NOT:

  • recurse into nested objects — runtime state holders (Collection
    objects, stores, Maps used as registries, sockets, Fastify/Mongo
    clients, module contexts) remain mutable by design;
  • walk prototype chains — `Object.create(ProtoCtx)` mutations through
    the prototype still reach the original;
  • call `Object.preventExtensions` — new top-level keys can still be
    added to `ß` after boot;
  • lock accessor properties (getter/setter pairs) — only data
    properties (descriptors with `value`) are locked. A later pass can
    decide whether accessors warrant their own treatment.

Use closures for genuine immutability guarantees; see
`ß.context.runAsSystem` for the canonical pattern.

### Why this exists

Reassigning `ß.basedata` (or any other framework-provided binding) at
runtime would silently swap out the implementation under every existing
caller. The seal turns that reassignment into a TypeError in strict
mode and a silent no-op everywhere else — either way, the binding
doesn't change.

### Function-rooted namespaces

`ß` is defined as `global["ß"] = () => {};` — an arrow function, not a
plain object. The seal accepts both function and object roots and walks
`Reflect.ownKeys(obj)` so symbol-keyed properties are sealed too.

### Historical note

An earlier implementation (renamed from `lock.mjs` to `seal.mjs`) bailed
out at `if (typeof obj !== "object" || obj === null) return obj;` —
which evaluates `true` for function roots and made the entire seal a
no-op since boot. Property descriptors on `ß` were `writable: true,
configurable: true` for the full lifetime of every thread. The current
implementation accepts function roots so the seal actually runs.
*/

export default function seal(obj) {
    if (obj === null) return obj;
    if (typeof obj !== "object" && typeof obj !== "function") return obj;

    for (const key of Reflect.ownKeys(obj)) {
        const descriptor = Object.getOwnPropertyDescriptor(obj, key);
        if (!descriptor) continue;
        // Only data properties — accessor properties (getter/setter pairs)
        // have different lock semantics and are deferred to a later pass.
        if (!("value" in descriptor)) continue;
        // Already locked.
        if (!descriptor.writable && !descriptor.configurable) continue;

        Object.defineProperty(obj, key, {
            value: descriptor.value,
            writable: false,
            configurable: false,
            enumerable: descriptor.enumerable,
        });
    }
    return obj;
}
