// @DOC Release scope of the framework collections, read from how the application checkout links them: the symlink layout is the declaration.
import fs from "node:fs";
import path from "node:path";
import { codePointCompare } from "./release-receipt.mjs";
import { APPLICATION_FRONTEND, INSTALL_SCRIPTS } from "./dependencies.mjs";

const real = (file) => {
    try {
        return fs.realpathSync(file);
    } catch {
        return null;
    }
};

function refuse(relative, reason) {
    throw new Error("Release scope refused: " + relative + " " + reason);
}

// The Git pathspecs a release exports from the framework checkout, one collection at a time:
//   - the application's <collection> resolves to the framework's own <collection> (a whole link, or the framework
//     checkout releasing itself): the collection ships whole;
//   - it is a real directory: it ships only its entries, and every entry must be a link to the framework entry of
//     the same name;
//   - anything else refuses the release and names the path.
// There is deliberately no exclusion list or switch. An empty directory refuses too: no pathspec for a collection
// would make `git ls-files -- <none>` list the whole framework repository.
export function frameworkScope(application, framework, collections) {
    const pathspecs = [];
    for (const name of collections) {
        const linked = path.join(application, name);
        const own = path.join(framework, name);
        const target = real(linked);
        if (target !== null && target === real(own)) {
            pathspecs.push(name);
            continue;
        }
        const stat = fs.lstatSync(linked, { throwIfNoEntry: false });
        if (!stat?.isDirectory()) refuse(name, "is neither a link to " + own + " nor a directory of per-module links");
        const entries = fs.readdirSync(linked).sort(codePointCompare);
        if (entries.length === 0) refuse(name, "is an empty directory: link the modules it ships, or link the collection whole");
        for (const entry of entries) {
            const relative = name + "/" + entry;
            if (!fs.lstatSync(path.join(linked, entry)).isSymbolicLink()) refuse(relative, "is not a link; a directory collection holds only links to framework entries");
            const resolved = real(path.join(linked, entry));
            if (resolved === null || resolved !== real(path.join(own, entry))) refuse(relative, "does not link to the same-named framework entry " + path.join(own, entry));
            pathspecs.push(relative);
        }
    }
    return pathspecs;
}

// The application-owned frontend manifest, carried without a deployment-scope.json entry: dependencies.mjs selects
// <project>/frontend/package.json whenever it exists, so the release carries what the framework reads, by the same
// rule. The lock and the install-script reviews go only with their package.json (alone they select nothing), and the
// reviews must go: the host refuses to install a lock with an unreviewed script. A scope that names the directory
// already ships it, so nothing is added and claim() never sees the file twice. `present(rel)` is the caller's view
// of the source (release-image.mjs prepare: the working tree, and in commit mode also the revision, so a newly
// added or deleted manifest reaches exportCommitted's dirty-scope refusal instead of passing silently).
// release-quick.mjs adopts exactly these on a quick deploy when the previous receipt lacks them: one list, so what a
// release can carry and what a quick deploy may adopt cannot drift apart.
export const CARRIED_MANIFESTS = ["package.json", "package-lock.json", INSTALL_SCRIPTS].map((name) => APPLICATION_FRONTEND + "/" + name);
export function applicationManifests(owned, present) {
    if (owned.includes(APPLICATION_FRONTEND)) return [];
    const [manifest, ...companions] = CARRIED_MANIFESTS;
    return present(manifest) ? [manifest, ...companions.filter(present)] : [];
}
