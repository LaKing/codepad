// @DOC Map hostname → thread of the instance's application domains (claims of threads with roles.servers.domainLogin); see include/applicationDomains.mjs.
import { applicationDomains as compute } from "../include/applicationDomains.mjs";

export default function applicationDomains() {
    return compute();
}
