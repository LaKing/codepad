// @DOC The session cookie Domain for a request host: `.${ß.HOSTNAME}`, or null (host-only) on an application domain; see include/applicationDomains.mjs.
import { sessionCookieDomain as compute } from "../include/applicationDomains.mjs";

export default function sessionCookieDomain(host) {
    return compute(host);
}
