// @DOC Computes vue directory targets for a given build, using the @group convention
// Supports: vue/, buildname.vue/, vue@threadname/, vue@role/, vue@role.prop:value/
// The directories this wires, for @boilerplate/tooling/check-module-dirs.mjs:
// @module-directory vue vue@* *.vue

export default function vueTargetDirectories(buildname) {
    const targets = [];

    targets.push("vue");
    targets.push(buildname + ".vue");

    // Mode-targeted component dirs (vue@dev/, vue@prod/) — parallel to the vue@thread/vue@role
    // variants below, gated on the run mode. Components live under all builds like plain vue/.
    if (ß.DEV) targets.push("vue@dev");
    if (ß.PROD) targets.push("vue@prod");

    const thread = ß.thread(buildname);
    if (thread) {
        targets.push("vue@" + buildname);
        for (const role of Object.keys(thread.roles || {})) {
            targets.push("vue@" + role);
            for (const prop of Object.keys(thread.roles[role])) {
                const value = thread.roles[role][prop];
                if (["string", "number", "boolean"].includes(typeof value)) {
                    targets.push("vue@" + role + "." + prop + ":" + String(value));
                }
            }
        }
    }

    return targets;
}
