// @DOC Builds served content on first use, once per thread: one shared promise, kept on success, dropped on failure.

// Mechanism: the changelog route hook (hooks@servers/route.changelog.mjs) registers its route at boot and calls get()
// inside the handler, after the session guard, so a boot builds nothing and an anonymous request builds nothing.
// Concurrent first requests receive the same pending promise: one build, not one per request. A rejected build is
// forgotten as soon as it settles, so the next request starts a new one instead of replaying the failure.
export function lazyContent(build) {
    let pending = null;
    return function get() {
        if (pending === null) {
            const attempt = Promise.resolve().then(build);
            pending = attempt;
            attempt.catch(() => {
                if (pending === attempt) pending = null;
            });
        }
        return pending;
    };
}
