// @DOC The application domain an absolute https URL points at, or null — the only hosts the login thread hands a session to; see include/applicationDomains.mjs.
import { applicationDomainOf as compute } from "../include/applicationDomains.mjs";

export default function applicationDomainOf(url) {
    return compute(url);
}
