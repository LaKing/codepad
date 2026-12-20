// @DOC Quick-deploy verdict: which carried frontend manifests a quick deploy adopts into the receipt, what still needs the full release, and the host-side identity check under the deployment lock.
import fs from "node:fs";
import path from "node:path";
import { own, quickDeployBlockers, readPreviousReceipt, readReceipt, safePath, sha256File, stringList } from "./release-receipt.mjs";
import { CARRIED_MANIFESTS } from "./release-scope.mjs";

// Decision: a release that first carries the application's frontend manifest (release-scope.mjs applicationManifests)
// over a receipt that did not list it changes the root set, yet the host usually already runs exactly those bytes
// (they were placed before the release tooling carried them). Such a file is adopted: taken out of the candidate's
// view, so the unchanged quickDeployBlockers judges everything else exactly as before. Only CARRIED_MANIFESTS can be
// adopted, and only while the previous receipt lists the name nowhere; a listed manifest that changed still blocks.
export function quickVerdict(receipt, previous) {
    if (!previous) return { adopt: [], blockers: quickDeployBlockers(receipt, previous) };
    const before = stringList(previous.rootFiles, "rootFiles");
    const roots = stringList(receipt.rootFiles, "rootFiles");
    const adopt = CARRIED_MANIFESTS.filter((name) => roots.includes(name) && own(receipt.files, name) && !before.includes(name) && !own(previous.files, name));
    const files = Object.fromEntries(Object.entries(receipt.files).filter(([name]) => !adopt.includes(name)));
    const view = { ...receipt, rootFiles: roots.filter((name) => !adopt.includes(name)), files };
    return { adopt, blockers: quickDeployBlockers(view, previous) };
}

// Run by quick-deploy.sh on the host, under the host deployment lock and before anything is written; it only reads.
// The verdict is taken again against the host's own receipt, so a deployment between the authoring-side check and the
// lock cannot slip through. Mode is not part of the identity: the code sync aligns it without writing the bytes.
// Returns the adopted names; throws, naming why, when a quick deploy must not go out.
export function quickAdopt(candidate, previousFile, project) {
    const receipt = readReceipt(candidate);
    const { adopt, blockers } = quickVerdict(receipt, readPreviousReceipt(previousFile));
    if (blockers.length) throw new Error("this change needs the full release:\n  " + blockers.join("\n  "));
    for (const name of adopt) {
        const stat = fs.lstatSync(path.join(project, ...safePath(name)), { throwIfNoEntry: false });
        if (!stat?.isFile()) throw new Error(name + " is carried for the first time and is absent on the host (or not a regular file): the full release places it");
        const [host, expected] = [sha256File(path.join(project, ...safePath(name))), receipt.files[name].sha256];
        const short = (hash) => hash.slice(0, 12);
        if (host !== expected)
            throw new Error(`${name} is carried for the first time and differs on the host (host ${short(host)}, candidate ${short(expected)}): the full release installs it`);
    }
    return adopt;
}
