// @DOC Disposal registry — every heavy resource gets an idempotent dispose() and is watched for leaks

/* @DOC

### `ß.dispose`

Mandatory disposal contract for objects that own OS-level resources
(streams, spawned processes, API keep-alives, buffers, timers). Two
framework-level guarantees:

1. **Idempotent `.dispose()`** — installed on every tracked object. Calling
   `.dispose()` twice is safe; a NOP the second time.
2. **Leak warning at GC** — if an object is garbage-collected before its
   `.dispose()` was called, a warning line hits the logs via a
   `FinalizationRegistry`. Real leaks surface themselves instead of
   lurking invisibly.

#### Usage

```javascript
const bridge = createVoiceBridge(...);
bridge.dispose = () => { stream.end(); ffmpeg.kill(); };
ß.dispose.track(bridge, { name: "voiceBridge:" + sessionId });

// Later — release deterministically:
bridge.dispose();

// If we forget, and the bridge is GC'd:
// → "Disposable voiceBridge:abc was garbage-collected without dispose() —
//    likely resource leak"
```

#### API

| Method | Description |
|--------|-------------|
| `ß.dispose.track(obj, { name })` | Install idempotent dispose + register for leak detection |
| `ß.dispose.untrack(obj)` | Unregister without disposing (use sparingly — only when ownership transfers) |

Any `obj.dispose` that exists before `track()` is preserved; `track()`
wraps it. After `track()`, calling `obj.dispose()` runs the original
cleanup, flips the "disposed" flag, and unregisters from the finalizer
so the leak warning does NOT fire.

Back-compat **aliases are handled too**: any own property that pointed at
the same pre-track dispose function (e.g. `obj.close = obj.dispose` set
before `track()`) is re-pointed to the wrapper. So calling the alias
(`obj.close()`) also disarms the leak watcher — otherwise it would run
the raw cleanup but leave the finalizer registered, producing a *false*
"garbage-collected without dispose()" warning after the object is freed
via the alias. Aliases that hold a different function are left untouched.

*/

const tracked = new WeakMap();

const registry = new FinalizationRegistry((meta) => {
    if (meta.disposed) return;
    const name = meta.name || "unknown";
    // ß.err emits with a red prefix and routes to project.log —
    // makes leaks visible without wiring into every module.
    try {
        ß.err("Disposable " + name + " was garbage-collected without dispose() — likely resource leak");
    } catch (e) { void e; }
});

function track(obj, { name } = {}) {
    if (!obj || typeof obj !== "object") return obj;
    if (tracked.has(obj)) return obj;

    const meta = { name: name || obj.constructor?.name || "anonymous", disposed: false };
    const rawDispose = typeof obj.dispose === "function" ? obj.dispose : null;
    const origDispose = rawDispose ? rawDispose.bind(obj) : null;

    obj.dispose = function dispose() {
        if (meta.disposed) return;
        meta.disposed = true;
        registry.unregister(obj);
        if (origDispose) {
            try { return origDispose(); } catch (e) { ß.err("dispose(" + meta.name + ") threw:", e?.message || e); }
        }
    };

    // Re-point back-compat aliases (e.g. obj.close = obj.dispose set
    // before track()) to the wrapper. Without this, calling the alias
    // would run the raw cleanup but leave the finalizer armed — a false
    // leak warning after the object is freed via the alias. Only own
    // props that strictly equal the pre-track dispose are touched.
    if (rawDispose) {
        for (const k of Object.keys(obj)) {
            if (k !== "dispose" && obj[k] === rawDispose) obj[k] = obj.dispose;
        }
    }

    registry.register(obj, meta, obj);
    tracked.set(obj, meta);
    return obj;
}

function untrack(obj) {
    if (!obj || typeof obj !== "object") return;
    const meta = tracked.get(obj);
    if (!meta) return;
    meta.disposed = true; // silence the finalizer
    registry.unregister(obj);
    tracked.delete(obj);
}

export default { track, untrack };
