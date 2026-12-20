// @DOC Generates 8-char SHA256 hash from string
// NO CONSUMER: nothing in the framework or the applications calls ß.shaHash. It stays published on purpose; drop this line with the first caller.
import crypto from "node:crypto";

export default function shaHash(s = crypto.randomBytes(16).toString("hex")) {
    return crypto.createHash("sha256").update(s).digest("hex").substring(0, 8);
}
