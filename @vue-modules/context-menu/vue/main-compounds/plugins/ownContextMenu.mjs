// @DOC Decides when the global right-click handler stands aside for a component that owns its own context menu.
// Pure on purpose (no imports): the worker selftest imports it in Node, where `vue` is not resolvable.

export const OWN_CONTEXTMENU_ATTRIBUTE = "data-own-contextmenu";

// Decision: an explicit DOM opt-out rather than `event.defaultPrevented`. Whether the owner's
// listener has already run when the document handler sees the event depends on listener
// registration order (capture vs bubble, which was added first), so `defaultPrevented` cannot be
// relied on. An element carrying the attribute (or any ancestor of the target carrying it) tells
// the global handler to do nothing; the owner then suppresses the native menu itself and opens
// the framework menu through useContextMenu().showContextMenu.
//
// CodeMirror owns its own document model: the custom v-cmd menu's value-level paste/clear
// (setValue → data.value) never reaches the editor, and execCommand-based cut/paste don't
// propagate into CM's state. Inside a code editor the global handler also stands aside, so the
// browser's native context menu opens and CM handles its copy/cut/paste events natively.
export function standsAside(event) {
    const target = event?.target;
    if (!target || typeof target.closest !== "function") return false;
    return !!(target.closest("[" + OWN_CONTEXTMENU_ATTRIBUTE + "]") || target.closest(".cm-editor"));
}
