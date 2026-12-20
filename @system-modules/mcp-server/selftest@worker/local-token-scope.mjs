// @DOC Selftest: the local MCP token is loaded on the mcp thread only (one report, not one per thread), keeps its fail-closed policy, and is loud on every deployment
/* global ß */
//
// A missing secrets/mcp-local-token.json used to log one red line per thread (the definition sat in config/).
// The definition now lives in config@mcp/, and only an instance started with BOILERPLATE_INSTANCE=ephemeral
// reports the absence as a notice. These pins keep that from drifting back.
import localToken, { FILE, TOKEN_PATTERN } from "../config@mcp/localToken.mjs";

export default async function () {
    if (ß.config?.["mcp-server"]?.localToken !== undefined) throw new Error("the local MCP token was loaded on " + ß.THREAD + " — it belongs to the mcp thread only (config@mcp/)");

    const def = localToken();
    if (def.file !== FILE || FILE !== "mcp-local-token.json") throw new Error("the token file name changed: " + def.file);
    if (def.secret !== true || def.required !== true || def.failure !== "skip" || def.defaults !== undefined) {
        throw new Error("the token definition must stay secret, required, failure:skip and without defaults (no blueprint, no invented token)");
    }
    if (def.validate({ token: "a".repeat(64), user_id: "x" }) !== true) throw new Error("a 64-hex token must validate");
    for (const value of [null, [], {}, { token: "short" }, { token: "A".repeat(64) }]) {
        if (def.validate(value) === true) throw new Error("an invalid token value validated: " + JSON.stringify(value));
    }
    if (!TOKEN_PATTERN.test("0".repeat(64))) throw new Error("TOKEN_PATTERN must accept 64 lowercase hex");

    // Deployment by default: only the starter's ephemeral declaration lowers the report.
    const expected = ß.EPHEMERAL_INSTANCE === true ? "notice" : "error";
    if (def.absent !== expected) {
        throw new Error("absent is '" + def.absent + "' with ß.EPHEMERAL_INSTANCE=" + ß.EPHEMERAL_INSTANCE + ", expected '" + expected + "'");
    }
    if (!/mcp-token\.mjs provision/.test(def.hint)) throw new Error("the absence hint must say how to provision the token: " + def.hint);
}
