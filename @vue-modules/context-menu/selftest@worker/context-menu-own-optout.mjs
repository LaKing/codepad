// @DOC The global right-click handler stands aside inside [data-own-contextmenu] (and code editors) by DOM lookup, never by defaultPrevented.
import assert from "node:assert/strict";
export default async function () {
    const { standsAside, OWN_CONTEXTMENU_ATTRIBUTE } = await import("../vue/main-compounds/plugins/ownContextMenu.mjs");
    assert.equal(OWN_CONTEXTMENU_ATTRIBUTE, "data-own-contextmenu");

    // A fake target whose ancestors match the given selectors (what Element.closest answers).
    const target = (...matching) => ({ closest: (selector) => (matching.includes(selector) ? {} : null) });

    assert.equal(standsAside({ target: target("[data-own-contextmenu]") }), true, "inside an owner element");
    assert.equal(standsAside({ target: target(".cm-editor") }), true, "inside a code editor");
    assert.equal(standsAside({ target: target() }), false, "an ordinary element gets the framework menu");
    // Listener order must not matter: an already default-prevented event without the attribute
    // still gets the framework menu.
    assert.equal(standsAside({ target: target(), defaultPrevented: true }), false, "defaultPrevented alone is no opt-out");
    // Text nodes / window targets have no closest().
    assert.equal(standsAside({ target: {} }), false);
    assert.equal(standsAside({ target: null }), false);
    assert.equal(standsAside(undefined), false);
}
