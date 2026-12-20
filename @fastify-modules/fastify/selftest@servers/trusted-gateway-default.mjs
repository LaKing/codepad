// @DOC The backend's default proxy trust is loopback only: HTTP authority is never inferred from a routing gateway (the front proxy pins the same default).
import assert from "node:assert/strict";
import backend from "../config/fastifyOptions.mjs";
export default async function () {
    assert.deepEqual(backend().defaults.trustProxy, ["127.0.0.1", "::1"]);
}
