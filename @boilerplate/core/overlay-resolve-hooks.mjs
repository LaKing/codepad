// @DOC ESM resolve hooks for a persona thread's source overlay, copies and source root: an overlay or copies file resolves its imports as if it sat at its loaded path, and a source-root file its package imports as if it sat at its deployed path
// Mechanism: registered with module.register() by core/init-threads.mjs, only in a persona thread launched with an
// overlay, a copies root or a source root; Node runs this module on its loader thread and hands it { overlayRoot,
// copiesRoot, roots, observer } (plus sourceRoot and packageRoots with a source root) through initialize(). The rule is
// resolveParent in core/thread-persona.mjs.
// Decision: only the PARENT is mapped, never the specifier. An overlay carries the channel handler files alone
// (@boilerplate/tooling/hmr.sh), so `../include/x.mjs` must reach the loaded include/ (the deployed one, or the source
// root's) and a bare package name the deployed module's node_modules; mapping the parent gives exactly the resolution
// the loaded file would get. A source root carries no node_modules, and a walk-up from it could reach a foreign tree
// (the vite-hmr session's frontend node_modules), so its package imports start from the deployed path instead.
// Mechanism: `observer` (core/thread-persona.mjs observeResolutions) gets the path of every file: URL resolved, once
// each, and "flushed" in answer to "flush"; the port is FIFO, so that answer follows every path posted before it.
import { fileURLToPath } from "node:url";
import { resolveParent } from "./thread-persona.mjs";

let options = null;
const posted = new Set();

export async function initialize(data) {
    options = data;
    options?.observer?.on("message", (message) => {
        if (message === "flush") options.observer.postMessage("flushed");
    });
}

export async function resolve(specifier, context, nextResolve) {
    const parentURL = options ? resolveParent(specifier, context.parentURL, options) : null;
    const result = await (parentURL === null ? nextResolve(specifier, context) : nextResolve(specifier, { ...context, parentURL }));
    if (options?.observer && typeof result?.url === "string" && result.url.startsWith("file:") && !posted.has(result.url)) {
        posted.add(result.url);
        options.observer.postMessage(fileURLToPath(result.url));
    }
    return result;
}
