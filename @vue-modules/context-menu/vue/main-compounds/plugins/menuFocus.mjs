// @DOC Decides whether a closed context menu gives the focus back to the element that had it before the menu opened.
// Pure on purpose (no imports): the worker selftest imports it in Node, where `vue` is not resolvable.

// The menu gives the focus back after its entry's `onClick` has ended, and that can wait for the server. An element the
// user (or the entry) focused meanwhile keeps it: taken back to a button, the text typed there would press the button.
// `active` is nobody's choice while it is the page itself or still a part of the menu.
export function givesFocusBack({ before, active, body, insideMenu }) {
    if (!before) return false;
    return !active || active === body || active === before || insideMenu(active);
}

// The whole app shares one menu, so an entry's action can end when a newer opening already shows. `insideMenu` cannot
// tell the two apart; the number of the opening can. Only the newest opening gives the focus back.
// `page` is the document (`activeElement`, `body`).
export function createMenuFocus({ page, insideMenu }) {
    let opening = 0;
    let before = null;

    return {
        // The element that gets the focus back from a menu requested now. Read it when the user asks for the menu: the
        // items can arrive later. A part of an earlier menu disappears with that menu, so that menu's element stands in.
        holder: () => (insideMenu(page.activeElement) ? before : page.activeElement),

        // Call it each time the menu is shown, also when the loaded items replace the "Loading..." menu: an entry
        // selected before that moment must not act on what is shown after it.
        opened(element) {
            opening += 1;
            before = element;
        },

        // Call it when the menu closes, before the entry's action starts. The returned function gives the focus back.
        closing() {
            const own = opening;
            return () => {
                if (own !== opening) return;
                const element = before;
                before = null;
                if (givesFocusBack({ before: element, active: page.activeElement, body: page.body, insideMenu })) element.focus();
            };
        },
    };
}
