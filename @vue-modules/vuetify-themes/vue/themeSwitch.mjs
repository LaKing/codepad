// @DOC Applies a Vuetify theme change with pointer/element transition origin and persists the choice.
import { setStoredTheme } from "@/vuetify-themes/themeStorage.mjs";

export async function switchTheme(theme, themeName, event) {
    // Only forward real pointer coordinates or a DOM element: keyboard-triggered
    // IconButton/MainButton clicks emit {} or synthetic (0, 0) events, which
    // would produce NaN or top-left origins in Vuetify's setTransitionOrigin.
    if (event) {
        if (typeof event.clientX === "number" && typeof event.clientY === "number" && (event.clientX !== 0 || event.clientY !== 0)) {
            theme.setTransitionOrigin(event);
        } else if (typeof Element !== "undefined" && event.currentTarget instanceof Element) {
            theme.setTransitionOrigin(event.currentTarget);
        } else if (typeof Element !== "undefined" && event instanceof Element) {
            theme.setTransitionOrigin(event);
        }
    }
    await theme.change(themeName);
    setStoredTheme(themeName);
    return themeName;
}
