// @DOC Which threads a change reaches in a mixed-version rollout: the threads of a contract site, and the sites and threads a changed file outside every contract closure may change.
//
// contract-plan.mjs rollout() asks it. rows are the reload planner's answers for the changed paths. Everything here only
// narrows "possibly changed" to the threads that really load the changed file: one thread restarts as a whole, so a
// contract whose changed sites all sit on one thread has no mixed state, while any second thread keeps it coordinated.
import { FRONTEND_DIR } from "./reload-targeting.mjs";

const frontend = (file) => file.endsWith(".vue") || FRONTEND_DIR.test(file.split("/")[2] ?? "");

export function createReach({ inv, registry, rows }) {
    const all = registry ? Object.keys(registry.threads) : [];
    const hostOf = (p) => (rows.get(p)?.threads && !rows.get(p).full ? rows.get(p).threads : all);
    // The threads that run a site, or null when unknown.
    const threadsOf = (site) => (site.threads === undefined ? (site.threads = inv.siteThreads(site)) : site.threads);
    // The threads on which a changed site is new: all of them when a file of its closure changed, else those mark() found.
    const changedOn = (site) => site.on ?? threadsOf(site) ?? [];

    // The reason why an unattributed file may change the site, or null. A Vue file reaches the client sites of the builds
    // its directory feeds; it reaches the other sites only when code outside the frontend imports it.
    function mark(site, unattributed) {
        let reason = null;
        const on = new Set();
        for (const p of unattributed) {
            const vue = frontend(p) && (rows.get(p)?.importers ?? []).every(frontend);
            const builds = frontend(p) ? inv.buildsOf(p.split("/")[2]) : [];
            const shared = site.side === "client" && inv.buildsOf(site.file.split("/")[2]).some((b) => builds.includes(b));
            if (vue && !shared) continue;
            const threads = threadsOf(site);
            const hit = (threads ?? all).filter((t) => hostOf(p).includes(t));
            if (hit.length === 0 && threads !== null) continue;
            hit.forEach((t) => on.add(t));
            reason ??= "possibly changed via unattributed " + p + (shared ? " (frontend build " + builds.join(",") + ")" : "");
        }
        if (reason !== null) site.on = [...on];
        return reason;
    }
    return { all, hostOf, threadsOf, changedOn, mark };
}
