// @DOC The framework's own version — always `@boilerplate/version`, whatever the root `version` file is
/* @DOC
The framework component of `ß.BUILD_VERSION`. Present in every tree, vendored or
not, and never written by an application's release path.
*/
import fs from "node:fs";

export default () => {
    try {
        return fs.readFileSync("./@boilerplate/version", "utf-8").replace(/\r?\n?/g, "").trim() || "0.0.0";
    } catch {
        return "0.0.0";
    }
};
