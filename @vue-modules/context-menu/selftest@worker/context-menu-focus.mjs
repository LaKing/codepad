// @DOC Selftest: a closed context menu gives the focus back only while nobody has moved it to another element.
import assert from "node:assert/strict";
export default async function () {
    const { givesFocusBack } = await import("../vue/main-compounds/plugins/menuFocus.mjs");
    const [button, field, body, entry] = [{}, {}, {}, {}];
    const decide = (active, before = button) => givesFocusBack({ before, active, body, insideMenu: (el) => el === entry });

    assert.equal(decide(body), true, "the closed menu left the focus on the page");
    assert.equal(decide(null), true);
    assert.equal(decide(entry), true, "the closing menu still holds it");
    assert.equal(decide(button), true);
    assert.equal(decide(field), false, "a field clicked while the entry's action ran keeps the focus");
    assert.equal(decide(body, null), false, "nothing had the focus before");
}
