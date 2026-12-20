// @DOC A build without the instance's default language falls back to one of its own languages.
import assert from "node:assert/strict";
import { buildFallbackLang } from "../hooks@servers/route.index.mjs";

export default async function () {
    assert.equal(buildFallbackLang(["en", "hu"], "en"), "en");
    assert.equal(buildFallbackLang(["hu"], "en"), "hu");
    assert.equal(buildFallbackLang([], "en"), "en");
}
