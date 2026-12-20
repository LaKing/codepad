// @DOC The session signing secret definition is essential: failure policy "fatal", and its validator accepts only a non-empty string secret.
import assert from "node:assert/strict";
import definition from "../config/sessionSecret.mjs";

export default async function () {
    const def = definition();
    assert.equal(def.failure, "fatal");
    for (const invalid of [null, {}, { secret: "" }, { secret: 123 }]) assert.equal(def.validate(invalid), false);
    assert.equal(def.validate({ secret: "existing-signing-identity" }), true);
}
