// @DOC Selftest: the late end of an earlier context menu's action moves no focus while a newer menu is open, and the newer menu still gives the focus back.
import assert from "node:assert/strict";
export default async function () {
    const { createMenuFocus } = await import("../vue/main-compounds/plugins/menuFocus.mjs");

    // A fake document: focus() on an element makes it the active one, as in the browser.
    const setup = () => {
        const page = { body: { name: "body" } };
        const element = (name, inMenu = false) => ({
            name,
            inMenu,
            focus() {
                page.activeElement = this;
            },
        });
        const menu = createMenuFocus({ page, insideMenu: (el) => Boolean(el?.inMenu) });
        const open = (from) => {
            from.focus();
            menu.opened(menu.holder());
        };
        return { page, menu, open, button: element("button"), field: element("field"), entryA: element("entry of A", true), inputB: element("input of B", true) };
    };

    {
        const { page, menu, open, button, field, inputB } = setup();
        open(button);
        const endOfA = menu.closing();
        open(field);
        inputB.focus();
        endOfA();
        assert.equal(page.activeElement, inputB, "the end of A's action leaves the focus in the input of the open menu B");
        menu.closing()();
        assert.equal(page.activeElement, field, "B gives the focus back to the element that had it before B opened");
    }
    {
        const { page, menu, open, button, field } = setup();
        open(button);
        const endOfA = menu.closing();
        open(field);
        const endOfB = menu.closing();
        page.activeElement = page.body;
        endOfA();
        assert.equal(page.activeElement, page.body, "A moves no focus after B has closed, while B's own action runs");
        endOfB();
        assert.equal(page.activeElement, field);
    }
    {
        const { page, menu, open, button, entryA, inputB } = setup();
        open(button);
        const endOfA = menu.closing();
        open(entryA);
        inputB.focus();
        endOfA();
        assert.equal(page.activeElement, inputB);
        menu.closing()();
        assert.equal(page.activeElement, button, "an entry of A that opens B is gone with A: the element from before A gets the focus");
    }
    {
        const { page, menu, open, button, entryA } = setup();
        open(button);
        const holder = menu.holder();
        const endOfLoadingEntry = menu.closing();
        menu.opened(holder);
        entryA.focus();
        endOfLoadingEntry();
        assert.equal(page.activeElement, entryA, "an entry selected while the items loaded does not act on the loaded menu");
        menu.closing()();
        assert.equal(page.activeElement, button);
    }
    {
        const { page, menu, open, button, field } = setup();
        open(button);
        const end = menu.closing();
        page.activeElement = page.body;
        end();
        assert.equal(page.activeElement, button, "a single menu gives the focus back after the action ends");
        open(button);
        const secondEnd = menu.closing();
        field.focus();
        secondEnd();
        assert.equal(page.activeElement, field, "a field focused while the action ran keeps the focus");
    }
}
