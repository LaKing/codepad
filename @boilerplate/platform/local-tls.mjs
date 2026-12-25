// @DOC Verify the existing local proxy identity before startup. An incompatible pair needs explicit operator action.
import fs from "node:fs";
import path from "node:path";
import { createPrivateKey, X509Certificate } from "node:crypto";

export function verifyLocalIdentity(root) {
    const dir = path.join(root, "runtime", "cert");
    const file = (extension) => {
        const name = path.join(dir, "localhost." + extension);
        const info = fs.lstatSync(name, { throwIfNoEntry: false });
        if (!info?.isFile() || info.uid !== process.getuid()) throw new Error("Expected an owned TLS file " + name + ". Run macos.sh prepare on a new project.");
        return fs.readFileSync(name);
    };
    const cert = new X509Certificate(file("crt"));
    const key = createPrivateKey(file("key"));
    if (!cert.checkPrivateKey(key)) throw new Error("Local TLS certificate and key do not match");
    if (Date.now() < Date.parse(cert.validFrom) || Date.now() >= Date.parse(cert.validTo)) throw new Error("Local TLS identity outside its validity period");
    for (const host of ["bp.localhost", "login.bp.localhost", "admin.bp.localhost"]) {
        if (!cert.checkHost(host)) throw new Error("Existing TLS identity does not cover " + host + ". Use a fresh project or renew the certificate explicitly.");
    }
}
