// @DOC Decides whether a closed context menu gives the focus back to the element that had it before the menu opened.
// Pure on purpose (no imports): the worker selftest imports it in Node, where `vue` is not resolvable.

// The menu gives the focus back after its entry's `onClick` has ended, and that can wait for the server. An element the
// user (or the entry) focused meanwhile keeps it: taken back to a button, the text typed there would press the button.
// `active` is nobody's choice while it is the page itself or still a part of the menu.
export function givesFocusBack({ before, active, body, insideMenu }) {
    if (!before) return false;
    return !active || active === body || active === before || insideMenu(active);
}
