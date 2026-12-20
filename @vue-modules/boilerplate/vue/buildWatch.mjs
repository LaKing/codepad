// @DOC Reloads an outdated bundle when the application socket reports a different build for this language.
import ß from "./boilerplate.mjs";

export function watchSocketBuild(socket, { BUILD_ID, LANG } = ß, page = globalThis) {
    if (!BUILD_ID) return () => false; // Vite serve and HMR have no installed bundle.

    const key = "bp:build-reload:" + LANG;
    let reloading = false;
    function check(builds) {
        const expected = builds?.[LANG];
        if (reloading) return true;
        if (typeof expected !== "string" || !/^[a-f0-9]{64}$/.test(expected)) return false;
        try {
            // A stale proxy can return the same old page on reload. Try once per target in this tab.
            if (expected === BUILD_ID) {
                page.sessionStorage.removeItem(key);
                return false;
            }
            if (page.sessionStorage.getItem(key) === expected) return false;
            page.sessionStorage.setItem(key, expected);
        } catch {
            if (expected === BUILD_ID || page.performance.getEntriesByType("navigation")[0]?.type === "reload") return false;
        }
        reloading = true;
        page.location.reload();
        return true;
    }

    socket.on("frontend-builds", check);
    return check;
}
