// @DOC Application domains (include/applicationDomains.mjs): only claims the proxy routes to a thread with roles.servers.domainLogin count, the cookie Domain is host-only there and `.${ß.HOSTNAME}` for every other host, and only an https URL on such a domain is a handoff target.
import assert from "node:assert/strict";
import { applicationDomainOf, applicationDomains, normalizeHost, sessionCookieDomain } from "../include/applicationDomains.mjs";

export default async function () {
    const threads = {
        brand: { roles: { servers: { domainLogin: true, domains: ["Brand.example", "www.brand.example."] } } },
        site: { roles: { servers: { domains: ["site.example", "shared.example"] } } },
        // Claims shared.example too, but "site" wins it at the proxy (localeCompare order), so it stays a plain claim.
        studio: { roles: { servers: { domainLogin: true, domains: ["shared.example"] } } },
        rogue: { roles: { servers: { domainLogin: "yes", domains: ["rogue.example"] } } },
        admin: { roles: { servers: {} } },
        worker: { roles: {} },
    };
    const domains = applicationDomains(Object.keys(threads), (name) => threads[name]);
    assert.deepEqual([...domains], [["brand.example", "brand"], ["www.brand.example", "brand"]], "only domainLogin === true claims, normalised");

    assert.equal(normalizeHost("Brand.Example.:443"), "brand.example");
    assert.equal(sessionCookieDomain("brand.example:443", domains), null, "host-only on an application domain");
    for (const host of ["site.example", "admin." + ß.HOSTNAME, ß.HOSTNAME, "evil.example", "", undefined]) assert.equal(sessionCookieDomain(host, domains), `.${ß.HOSTNAME}`, "instance domain for " + host);

    assert.equal(applicationDomainOf("https://brand.example/szerviz?x=1", domains), "brand.example");
    assert.equal(applicationDomainOf("https://WWW.brand.example./", domains), "www.brand.example");
    for (const url of [
        "http://brand.example/",
        "https://user@brand.example/",
        "https://brand.example.evil.example/",
        "https://evil.example/@brand.example",
        "https://site.example/",
        "https://shared.example/",
        "//brand.example/",
        "/szerviz",
        "javascript:alert(1)",
        "",
        null,
    ])
        assert.equal(applicationDomainOf(url, domains), null, "not a handoff target: " + url);

    // The live instance: whatever it declares, the instance domain itself is never an application domain.
    assert.equal(sessionCookieDomain(ß.HOSTNAME), `.${ß.HOSTNAME}`);
}
