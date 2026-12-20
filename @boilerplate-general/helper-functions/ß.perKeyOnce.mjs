// @DOC Promise-cache factory — make check-then-set-with-await race-safe by construction

/* @DOC

### `ß.perKeyOnce()`

Returns a closure-backed memoizer that ensures **one factory execution per key**,
even across concurrent awaits. The classic footgun

```javascript
if (!map.has(k)) map.set(k, await factory());
return map.get(k);
```

has a race: two concurrent callers both see `!has(k)`, both start `factory()`,
both `set()` — the orphan from the loser of the race still ran and its side
effects (connections, spawned children, allocated buffers) leak.

`perKeyOnce` stores the **promise** instead of the resolved value, so concurrent
callers share the in-flight call.

#### Usage

```javascript
const cache = ß.perKeyOnce();

async function getManager(sessionId) {
    return cache(sessionId, () => createExpensiveManager(sessionId));
    // concurrent callers with the same sessionId share the factory's promise.
}
```

#### Cache management

| Method | Description |
|--------|-------------|
| `cache(key, factory)` | Returns the cached promise, or creates one via `factory()` |
| `cache.has(key)` | Whether an entry exists (resolved or pending) |
| `cache.get(key)` | Returns the stored promise (or `undefined`) |
| `cache.delete(key)` | Remove an entry (next call re-runs factory) |
| `cache.clear()` | Drop every entry |
| `cache.size()` | Current number of entries |

#### Error handling

If `factory()` rejects, the entry is removed automatically so a later call can
retry. All concurrent awaiters still see the rejection from the failing call.

*/

export default function perKeyOnce() {
    const cache = new Map();

    const fn = (key, factory) => {
        let p = cache.get(key);
        if (p) return p;
        p = Promise.resolve().then(() => factory());
        // Purge failed entries so a retry is possible. Attaching a
        // separate .catch() handler also prevents an unhandled-rejection
        // warning if no caller happens to await before it rejects.
        p.catch(() => { if (cache.get(key) === p) cache.delete(key); });
        cache.set(key, p);
        return p;
    };

    fn.has = (key) => cache.has(key);
    fn.get = (key) => cache.get(key);
    fn.delete = (key) => cache.delete(key);
    fn.clear = () => cache.clear();
    fn.size = () => cache.size;
    // Iteration over resolved entries — useful for "shed all caches"
    // style operations where you want to touch every instance.
    // Pending/rejected entries are yielded too; the caller awaits the
    // promise and decides what to do with rejections.
    fn.keys = () => cache.keys();
    fn.values = () => cache.values();
    fn.entries = () => cache.entries();

    return fn;
}
