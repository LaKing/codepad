// @DOC Selftest loader — hands module selftest/ directories to ß.selftest: imported at boot in development, on the first run in production
import fs from "node:fs";
import path from "node:path";
import { reasonOf } from "./include/load.mjs";

async function selftestModuleDirProcessor(loader) {
    if (!this.folders.includes(loader)) return;
    const module = this.module;

    // Module-level `serial` (module-root selftest.json): none of this module's tests may run beside
    // any other test. Read per selftest directory; registering it twice is harmless.
    const declaration = path.join(this.repository, this.collection, this.module, "selftest.json");
    if (fs.existsSync(declaration)) {
        let serial;
        try {
            serial = JSON.parse(fs.readFileSync(declaration, "utf8")).serial;
        } catch (e) {
            this.err("Unreadable selftest.json, module treated as serial: " + e.message);
        }
        ß.selftest.serialModule(module, reasonOf(serial, "selftest.json", this));
    }

    // Decision: a production thread imports no test code at boot (ß.selftest.discover), so a broken selftest file
    // cannot stop it; the selftest CLI imports the tests on demand. Development imports them here, as before.
    const dir = path.join(this.repository, this.collection, this.module, loader);
    await ß.selftest.discover({ dir, module, loader, context: this, production: ß.PROD });
}

export default function () {
    ß.thread.loadTargetDirectories("selftest").implement((target) =>
        ß.ModuleManager.registerModuleLoader(
            target,
            async function selftestModuledirLoader() {
                await selftestModuleDirProcessor.call(this, target);
            },
            { requiresDirectory: true },
        ),
    );
}
