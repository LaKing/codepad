// @DOC Calculates SHA256 checksum for a file
// NO CONSUMER: nothing in the framework or the applications calls ß.fs.getFileChecksum. It stays published on purpose; drop this line with the first caller.
import crypto from "crypto";
import fs from "fs";

export default async function getFileChecksum(filePath) {
    if (!(await ß.fs.isFile(filePath))) return "";

    return new Promise((resolve, reject) => {
        const hash = crypto.createHash("sha256");
        const stream = fs.createReadStream(filePath);

        stream.on("data", (data) => hash.update(data));
        stream.on("end", () => resolve(hash.digest("hex")));
        stream.on("error", reject);
    });
}