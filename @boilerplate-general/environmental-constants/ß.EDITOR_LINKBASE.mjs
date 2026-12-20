// @DOC Base URL for code editor file links
import * as os from "os";

// Resolved at load time (after the app config is merged onto ß). Domain comes from the
// application (ß.DEFAULT_DOMAIN / env), the editor port from ß.EDITOR_PORT (default 9001) —
// no deployment-specific literal in the framework.
export default () => {
    const port = ß.EDITOR_PORT || process.env.EDITOR_PORT || 9001;
    let HOSTNAME = os.hostname();
    if (HOSTNAME.indexOf(".") < 0) {
        const domain = ß.DEFAULT_DOMAIN || process.env.DEFAULT_DOMAIN;
        if (domain) HOSTNAME += "." + domain;
    }
    return "https://" + HOSTNAME + ":" + port;
};
