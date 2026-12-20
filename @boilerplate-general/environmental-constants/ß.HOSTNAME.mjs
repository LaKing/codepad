// @DOC Returns fully qualified domain name hostname
import * as os from "os";

export default async () => {
    const HOSTNAME = os.hostname();
    // A bare hostname (no domain) is qualified with the APPLICATION-provided default
    // domain — the framework names no specific deployment. An app declares its domain
    // in its entry config, e.g. boilerplate({ DEFAULT_DOMAIN: "example.com" }), or via
    // the DEFAULT_DOMAIN env var. If neither is set, the bare hostname is returned.
    if (HOSTNAME.indexOf(".") < 0) {
        const domain = ß.DEFAULT_DOMAIN || process.env.DEFAULT_DOMAIN;
        if (domain) return HOSTNAME + "." + domain;
    }

    return HOSTNAME;
};
