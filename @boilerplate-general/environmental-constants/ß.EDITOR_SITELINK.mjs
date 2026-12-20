// @DOC Returns full editor site link URL
// NO CONSUMER: nothing in the framework or the applications reads ß.EDITOR_SITELINK. It stays published on purpose; drop this line with the first caller.
// The same value as ß.EDITOR_LINKBASE.
import * as os from "os";

export default async () => {
    const port = ß.EDITOR_PORT || process.env.EDITOR_PORT || 9001;
    let HOSTNAME = os.hostname();
    if (HOSTNAME.indexOf(".") < 0) {
        const domain = ß.DEFAULT_DOMAIN || process.env.DEFAULT_DOMAIN;
        if (domain) HOSTNAME += "." + domain;
    }
    return "https://" + HOSTNAME + ":" + port;
};
