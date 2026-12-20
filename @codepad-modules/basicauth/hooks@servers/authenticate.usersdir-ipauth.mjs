// @DOC Auth hook for IP-based authentication - auto-authenticates users by matching client IP
// User structure: USERS_DIR/<username>/.ip contains the allowed IP address
import { promises as fs } from "fs";
import path from "path";

// Index 30: last in the authenticate chain (devel 10, credentials 20). The users root is ß.USERS_DIR
// only; the former hard-coded fallback to the old shared users root is gone with the relocation to
// <project root>/users, so the retired location can never resurface silently.
export const index = 30;

export default async function ipAuth({ username, req, reply }) {
    const USERS_DIR = ß.USERS_DIR;
    if (typeof USERS_DIR !== "string" || USERS_DIR === "") return {};

    try {
        // Derive the client IP from Fastify's trusted-proxy machinery (req.ip),
        // NEVER from the raw x-forwarded-for header — that header is fully
        // client-controlled and reading it here is a pre-auth impersonation
        // bypass. req.ip honors the configured trustProxy chain, which trusts
        // loopback plus this container's own default gateway and NOTHING else --
        // haproxy runs on the container host, so the gateway is the only hop that
        // may speak for a client (see @fastify-modules/fastify/config/fastifyOptions.mjs
        // for why the bridge's /8 must never be trusted here). A directly connected
        // caller therefore cannot forge it via X-Forwarded-For. (audit 2026-07-02 #001)
        //
        // req.ip has already SELECTED the trusted hop, but it returns the address
        // in Fastify's verbatim spelling — an IPv4 client on a dual-stack listener
        // (or an X-Forwarded-For written in that form) yields "::ffff:1.2.3.4",
        // which never string-equals the "1.2.3.4" in a .ip file. clientIp is the
        // canonical resolver and its stripMapped() is the documented normalization
        // for exactly this comparison; trustProxy:false asks it to normalize the
        // spelling only, without re-selecting a hop. The socket surface already
        // passes a clientIp-normalized address (socketio.init.mjs), so both
        // surfaces now agree by construction instead of by coincidence.
        const clientIP = this.ingress(ß.module.fastify).fun.clientIp({ remoteAddress: req.ip, trustProxy: false });
        if (!clientIP) return {};

        // This hook runs on the CREDENTIALED call too, and it is the LAST handler in
        // the authenticate sequence, so an IP-derived username used to Object.assign
        // over the one the password hook had just verified. Result: from any IP-authorized
        // address, every OTHER user was locked out — route.basicauth's o.username
        // === username guard saw the overwritten name and answered 401 to correct
        // credentials, in a loop with no way out. When a username is claimed, answer
        // only for that username (or abstain).
        const candidates = username ? [username] : await fs.readdir(USERS_DIR);

        const usersRoot = path.resolve(USERS_DIR);
        for (const user of candidates) {
            // Same direct-child containment the credentials source applies (audit 2026-07-02 #012): a
            // claimed username is attacker-controlled and must not read a .ip elsewhere.
            const userDir = path.resolve(usersRoot, user);
            if (path.dirname(userDir) !== usersRoot) continue;
            try {
                const storedIP = await fs.readFile(path.join(userDir, ".ip"), "utf8");
                if (clientIP === storedIP.trim()) return { username: user, source: "ip" };
            } catch {
                continue;
            }
        }

        return {};
    } catch {
        return {};
    }
}
