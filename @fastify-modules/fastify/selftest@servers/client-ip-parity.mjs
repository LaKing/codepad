// @DOC Differential test: `fun/clientIp` must return exactly what Fastify's own `request.ip` returns,
// for every shape `trustProxy` accepts. This is the guarantee the Socket.IO connection handler relies
// on — if the two ever disagree, one surface authenticates a client the other would reject, which is
// how an X-Forwarded-For bypass gets reintroduced.
//
// Fastify is driven for real (a live instance per configuration, exercised through `inject()` with an
// explicit remoteAddress), so this compares against the actual implementation rather than against a
// second copy of our own reasoning.
//
// Safe on a live thread: no filesystem, no network listener (`inject` never binds a port), no shared
// state — each case builds and closes its own instance.
import Fastify from "fastify";
import clientIp from "../fun/clientIp.mjs";

function assert(condition, message) {
    if (!condition) throw new Error("client-ip-parity: " + message);
}

// Every trustProxy shape Fastify supports, including the ones a hand-written resolver gets wrong.
const CONFIGURATIONS = [
    { label: "false (trust nobody)", trustProxy: false },
    { label: "undefined (trust nobody)", trustProxy: undefined },
    { label: "true (trust everything)", trustProxy: true },
    { label: "exact list (this deployment)", trustProxy: ["127.0.0.1", "::1", "10.60.0.1"] },
    { label: "CIDR block", trustProxy: ["127.0.0.0/8"] },
    { label: "named range", trustProxy: "loopback" },
    { label: "comma-separated string", trustProxy: "127.0.0.1, 10.60.0.1" },
    { label: "hop count 1", trustProxy: 1 },
    { label: "hop count 2", trustProxy: 2 },
    { label: "predicate", trustProxy: (addr) => addr === "127.0.0.1" || addr === "10.60.0.1" },
];

// remoteAddress = the immediate peer; xff = whatever the client claims.
const CASES = [
    { label: "no header, loopback peer", remoteAddress: "127.0.0.1" },
    { label: "no header, public peer", remoteAddress: "203.0.113.9" },
    { label: "FORGED from a direct public peer", remoteAddress: "203.0.113.9", xff: "10.0.0.5" },
    { label: "FORGED loopback from a public peer", remoteAddress: "203.0.113.9", xff: "127.0.0.1" },
    { label: "FORGED chain ending in a real proxy", remoteAddress: "203.0.113.9", xff: "1.2.3.4, 10.60.0.1" },
    { label: "genuine single hop via loopback", remoteAddress: "127.0.0.1", xff: "198.51.100.7" },
    { label: "genuine hop via configured proxy", remoteAddress: "10.60.0.1", xff: "198.51.100.7" },
    { label: "client + our proxy hop", remoteAddress: "127.0.0.1", xff: "198.51.100.7, 10.60.0.1" },
    { label: "client prepends a fake hop", remoteAddress: "127.0.0.1", xff: "1.1.1.1, 198.51.100.7" },
    { label: "every hop trusted", remoteAddress: "127.0.0.1", xff: "::1, 127.0.0.1" },
    { label: "IPv4-mapped IPv6 peer", remoteAddress: "::ffff:127.0.0.1", xff: "198.51.100.7" },
    { label: "IPv4-mapped IPv6 in the chain", remoteAddress: "127.0.0.1", xff: "::ffff:198.51.100.7" },
    { label: "empty header", remoteAddress: "127.0.0.1", xff: "" },
    { label: "whitespace-only header", remoteAddress: "127.0.0.1", xff: "   " },
    { label: "malformed header", remoteAddress: "127.0.0.1", xff: "not-an-ip, ,," },
];

export default async function () {
    let compared = 0;

    for (const config of CONFIGURATIONS) {
        const app = Fastify({ trustProxy: config.trustProxy });
        app.get("/ip", async (request) => ({ ip: request.ip }));

        try {
            for (const testCase of CASES) {
                const headers = testCase.xff === undefined ? {} : { "x-forwarded-for": testCase.xff };

                const response = await app.inject({
                    method: "GET",
                    url: "/ip",
                    remoteAddress: testCase.remoteAddress,
                    headers,
                });
                const fastifyIp = response.json().ip;

                // normalize:false — compare exactly what Fastify produces, mapped-IPv6 form included.
                const ours = clientIp.call(
                    { config: { fastifyOptions: { trustProxy: config.trustProxy } } },
                    { headers, remoteAddress: testCase.remoteAddress, normalize: false },
                );

                assert(
                    ours === fastifyIp,
                    `[${config.label}] ${testCase.label}: socket resolver returned ${JSON.stringify(ours)}, Fastify request.ip returned ${JSON.stringify(fastifyIp)}`,
                );
                compared++;
            }
        } finally {
            await app.close();
        }
    }

    assert(compared === CONFIGURATIONS.length * CASES.length, `expected ${CONFIGURATIONS.length * CASES.length} comparisons, made ${compared}`);

    // The property the whole change exists for, stated independently of Fastify: a client that is not
    // behind a trusted proxy can never name itself.
    const deployment = ["127.0.0.1", "::1", "10.60.0.1"];
    const forged = clientIp.call(
        { config: { fastifyOptions: { trustProxy: deployment } } },
        { headers: { "x-forwarded-for": "127.0.0.1" }, remoteAddress: "203.0.113.9" },
    );
    assert(forged === "203.0.113.9", `a forged header from an untrusted peer was believed (got ${forged})`);

    // …and `false` must trust nobody, not fall back to loopback.
    const nobody = clientIp.call(
        { config: { fastifyOptions: { trustProxy: false } } },
        { headers: { "x-forwarded-for": "198.51.100.7" }, remoteAddress: "127.0.0.1" },
    );
    assert(nobody === "127.0.0.1", `trustProxy:false believed a header (got ${nobody})`);
}
