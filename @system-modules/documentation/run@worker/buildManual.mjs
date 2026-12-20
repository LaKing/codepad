// @DOC Builds the manual of every language of ß.LANGUAGES into the instance's runtime/ store; run only by a full production release.
// Mechanism: called by the worker's `build-manual` CLI command (hooks@worker/clicmd.build-manual.mjs), which deploy-release.sh
// runs once, after readiness, when it deploys to production; nothing calls it at boot or on a request. A failed language
// is returned as a value (the run loader's đ has already logged the extraction's own throw), never thrown.
import { manualDirectory, writeManuals } from "../include/manualStore.mjs";

export default async function ({ directory = manualDirectory() } = {}) {
    const languages = Object.keys(ß.LANGUAGES);
    return writeManuals({
        directory,
        languages,
        extract: async (lang) => (await this.run.extractManual({ lang, tag: lang.toUpperCase() })).html,
    });
}
