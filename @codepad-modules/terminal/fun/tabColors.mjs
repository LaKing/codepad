// @DOC The 12 predefined terminal tab colour keys — the accepted values of a session's `color`
// The client mirrors this key list (with its rendering values) in vue/tabColors.mjs; keep both in sync.
const TAB_COLORS = Object.freeze(["red", "pink", "purple", "indigo", "blue", "cyan", "teal", "green", "lime", "yellow", "orange", "brown"]);

export default function tabColors() {
    return TAB_COLORS;
}
