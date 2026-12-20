// @DOC The reported version: the framework version, extended by the application's own component when there is one
/* @DOC
`0.4.104` in the framework repo and in a framework-only deployment; `0.4.104:7`
in an application deployment whose own `version` file reads `7`. One string, one
owner per component (see ß.FRAMEWORK_VERSION and ß.APP_VERSION) — an operator
reading a boot line, a deploy banner or the MCP serverInfo sees both.

Self-contained on purpose: environmental constants are loaded in filename order,
so `ß.FRAMEWORK_VERSION` does not exist yet when this one is evaluated.
*/
import fs from "node:fs";

function read(file) {
    try {
        return fs.readFileSync(file, "utf-8").replace(/\r?\n?/g, "").trim();
    } catch {
        return "";
    }
}

export default () => {
    const framework = read("./@boilerplate/version") || "0.0.0";

    let application = "";
    try {
        if (fs.realpathSync("./version") !== fs.realpathSync("./@boilerplate/version")) application = read("./version");
    } catch {
        application = "";
    }

    return application === "" ? framework : framework + ":" + application;
};
