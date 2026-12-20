// @DOC Common theme color definitions
export const colors = {
    highlight: "#FFFF00",
    disabled: "#4B5563",
};

// @DOC Named row-colour palette for collection-view rows.
//
// Each token has a background (`rowbg-<token>`) and a matching text colour
// (`rowfg-<token>`). They are added to every theme's `colors` map so the
// collection table can resolve `document._color` to a theme-aware pair via
// `theme.current.value.colors["rowbg-" + token]`.
//
// The token list (`red`, `green`, `amber`, `blue`, `grey`) is mirrored on the
// server in `@database-modules/database-collection-view/fun/rowColors.mjs`,
// which drives the row context menu and the setter. Keep the two in sync —
// add a token here AND there.
//
// Light variant: pale background, dark text. Used by `light` and `daylight`.
export const rowColorsLight = {
    highlighted: "#FFD54F",
    focused: "#80CBC4",
    "rowbg-red": "#FFCDD2",
    "rowfg-red": "#B71C1C",
    "rowbg-green": "#C8E6C9",
    "rowfg-green": "#1B5E20",
    "rowbg-amber": "#FFE0B2",
    "rowfg-amber": "#E65100",
    "rowbg-blue": "#BBDEFB",
    "rowfg-blue": "#0D47A1",
    "rowbg-grey": "#E0E0E0",
    "rowfg-grey": "#424242",
};

// Dark variant: deep background, light text. Used by `dark` and `cobalt`.
export const rowColorsDark = {
    highlighted: "#665500",
    focused: "#00695C",
    "rowbg-red": "#5C1A1A",
    "rowfg-red": "#FFCDD2",
    "rowbg-green": "#1E4620",
    "rowfg-green": "#C8E6C9",
    "rowbg-amber": "#5C3A0E",
    "rowfg-amber": "#FFE0B2",
    "rowbg-blue": "#14365C",
    "rowfg-blue": "#BBDEFB",
    "rowbg-grey": "#3A3A3A",
    "rowfg-grey": "#E0E0E0",
};
