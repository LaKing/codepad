// @DOC Declares the session-secret.json config file with an auto-generated 32-byte hex secret
import { randomBytes } from "node:crypto";

export default function () {
    return {
        secret: true,
        failure: "fatal",
        validate: (value) => typeof value?.secret === "string" && value.secret.trim().length > 0,
        file: "session-secret.json",
        defaults: {
            secret: () => randomBytes(32).toString("hex"),
        },
    };
}
